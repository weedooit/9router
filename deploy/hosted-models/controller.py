#!/usr/bin/env python3
"""Expose the installed Weedoo Colab controller on a private Unix socket."""

import argparse
import json
import os
import re
import socket
import socketserver
import subprocess
import threading
import time
from pathlib import Path

STATE = Path.home() / ".local/share/weedoo-qwen4"
OPERATOR = Path.home() / ".local/bin/weedoo-qwen4"
MODEL_ID = re.compile(r"[a-z0-9][a-z0-9._:-]{0,79}", re.ASCII)
ENDPOINT = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9.-]{0,127}", re.ASCII)
GOOGLE_URL = re.compile(r"https://accounts\.google\.com/o/oauth2/[^\s\"'<>]+")
LOCK = threading.Lock()
STATUS_LOCK = threading.Lock()
JOB = None
SNAPSHOT = None
SAMPLED = 0


def command(*args, payload=None, timeout=28):
    response = subprocess.run([OPERATOR, *args], input=json.dumps(payload) if payload is not None else "",
                              text=True, capture_output=True, timeout=timeout)
    if response.returncode:
        detail = response.stderr.strip()
        if detail.startswith("Une commande Qwen 4"):
            raise ValueError("Une opération Colab est déjà en cours.")
        raise RuntimeError("Le contrôleur Colab ne peut pas terminer la lecture.")
    return response.stdout


def read_status(job):
    output = command("status")
    fields = {}
    for line in output.splitlines():
        for key, prefix in (("models", "Modèles Colab : "), ("route", "Route 9Router : "),
                            ("context", "Contexte Colab : ")):
            if line.startswith(prefix):
                fields[key] = line.removeprefix(prefix)
    models = json.loads(fields.get("models", "[]"))
    profiles = json.loads((STATE / "colab-models.json").read_text())
    custom = STATE / "models.json"
    if custom.is_file():
        profiles += json.loads(custom.read_text())
    by_id = {profile["id"]: profile for profile in profiles}
    for model in models:
        details = by_id.get(model["id"], {})
        model.update(size=details.get("size"), revision=details.get("revision"),
                     caches=details.get("context_presets", {}),
                     tools=model["id"] == "qwen3.8-27b-abliterated-iq4-xs")
    active = {"route": fields["route"], "context": int(fields["context"])} if "context" in fields else None
    return {"models": models, "active": active, "allocated": "[weedoo-qwen4-l4]" in output,
            "operation": public_job(job), "googleConnected": (STATE / "google-adc.json").is_file()}


def status(force=False):
    global SNAPSHOT, SAMPLED
    with LOCK:
        job = {key: value for key, value in (JOB or {}).items() if key != "process"}
    if job.get("running"):
        return job["previous"] | {"operation": public_job(job)}
    with STATUS_LOCK:
        if SNAPSHOT is not None and not force and time.monotonic() - SAMPLED < 2:
            return SNAPSHOT | {"operation": public_job(job)}
        try:
            SNAPSHOT = read_status(job)
            SAMPLED = time.monotonic()
            return SNAPSHOT
        except ValueError:
            return (SNAPSHOT or {"models": [], "active": None}) | {
                "operation": {"running": True, "label": "Opération Colab en cours"}
            }


def public_job(job):
    return {key: job[key] for key in ("running", "label", "message", "authorization", "failed") if key in job}


def start_job(action, args, payload, previous):
    global JOB
    labels = {"start": "Démarrage du modèle", "stop": "Arrêt du L4", "stop-all": "Arrêt des sessions Colab"}
    with LOCK:
        if JOB and JOB["running"]:
            raise ValueError("Une opération Colab est déjà en cours.")
        process = subprocess.Popen([OPERATOR, action, *args], text=True, stdin=subprocess.PIPE,
                                   stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                   env=os.environ | {"PYTHONUNBUFFERED": "1"}, start_new_session=True)
        JOB = {"running": True, "label": labels[action], "process": process, "previous": previous}
        if payload is not None:
            try:
                process.stdin.write(json.dumps(payload))
                process.stdin.close()
            except BrokenPipeError:
                pass
        threading.Thread(target=follow_job, args=(process, action), daemon=True).start()


def follow_job(process, action):
    global SAMPLED
    messages = {
        "Vérification 9Router": "Test de la route 9Router",
        "L4 actif": "Le modèle répond via 9Router.",
        "L4 arrêté": "Le L4 est arrêté.",
        "Arrêt demandé": "Arrêt des sessions sélectionnées",
        "Colab confirme": "Toutes les sessions sélectionnées sont arrêtées.",
        "Les sessions actives ont changé": "La liste des sessions a changé. Actualise-la avant de confirmer.",
    }
    with process.stdout:
        for line in process.stdout:
            url = GOOGLE_URL.search(line)
            match = next((message for prefix, message in messages.items() if line.startswith(prefix)), None)
            with LOCK:
                if match:
                    JOB["message"] = match
                if action == "start" and url:
                    JOB["authorization"] = url.group()
    code = process.wait()
    with LOCK:
        JOB.pop("authorization", None)
        JOB["running"] = False
        SAMPLED = 0
        JOB["failed"] = code != 0
        if code:
            JOB["message"] = (JOB.get("message") if JOB.get("message", "").startswith("La liste")
                              else "L’opération a échoué. Actualise l’état de la session avant de réessayer.")


def mutate(data):
    global SAMPLED
    action = data.get("action")
    if action == "resume":
        with LOCK:
            if not JOB or not JOB.get("authorization"):
                raise ValueError("Aucune autorisation Drive en attente.")
            try:
                JOB["process"].stdin.write("\n")
                JOB["process"].stdin.flush()
            except (BrokenPipeError, ValueError):
                raise ValueError("L’opération est terminée.") from None
            JOB.pop("authorization")
        return {"accepted": True}
    previous = status(force=True)
    if previous["operation"].get("running"):
        raise ValueError("Une opération Colab est déjà en cours.")
    if action == "add":
        spec = {key: data.get(key) for key in ("id", "name", "repo", "file", "context")}
        result = command("add-model", payload=spec, timeout=65)
        if not result.startswith("Profil ajouté : "):
            raise RuntimeError("Le profil n’a pas été ajouté.")
        SAMPLED = 0
        return {"accepted": True, "id": spec["id"]}
    if action == "start":
        model = next((model for model in previous["models"] if model["id"] == data.get("id")), None)
        context = data.get("context")
        if not model or not MODEL_ID.fullmatch(model["id"]) or type(context) is not int or context not in model["contexts"]:
            raise ValueError("Sélectionne un modèle et un contexte pris en charge.")
        start_job(action, ["--model", model["id"], "--context", str(context)], None, previous)
    elif action == "stop" and data.get("confirmed") is True:
        start_job(action, [], None, previous)
    elif action == "stop-all":
        endpoints = data.get("endpoints")
        if (not isinstance(endpoints, list) or not 1 <= len(endpoints) <= 20 or
                not all(isinstance(item, str) and ENDPOINT.fullmatch(item) for item in endpoints)):
            raise ValueError("Confirme la liste des sessions Colab.")
        start_job(action, [], endpoints, previous)
    else:
        raise ValueError("Action Colab inconnue ou non confirmée.")
    return {"accepted": True}


class Handler(socketserver.StreamRequestHandler):
    def handle(self):
        self.connection.settimeout(5)
        try:
            data = json.loads(self.rfile.readline(8193))
            if not isinstance(data, dict):
                raise ValueError("Requête invalide.")
            if data.get("action") == "status":
                result = status()
            elif data.get("action") == "metrics":
                result = json.loads(command("metrics"))
            else:
                result = mutate(data)
            response = {"data": result}
        except ValueError as error:
            response = {"status": 400, "error": str(error)}
        except (OSError, RuntimeError, subprocess.SubprocessError):
            response = {"status": 503, "error": "Opérateur Colab indisponible ou opération refusée."}
        try:
            self.wfile.write(json.dumps(response, ensure_ascii=False).encode() + b"\n")
        except OSError:
            pass


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--socket", required=True, type=Path)
    config = parser.parse_args()
    path = config.socket
    if path.is_socket():
        with socket.socket(socket.AF_UNIX) as probe:
            if probe.connect_ex(str(path)) == 0:
                raise SystemExit("Un contrôleur écoute déjà sur ce socket.")
        path.unlink()
    os.umask(0o077)
    with socketserver.ThreadingUnixStreamServer(str(path), Handler) as server:
        path.chmod(0o660)
        server.serve_forever()


if __name__ == "__main__":
    main()
