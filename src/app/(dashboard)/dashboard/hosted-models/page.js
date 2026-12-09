"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

const endpoint = "/api/hosted-models";
const number = new Intl.NumberFormat("fr-FR");
const section = "rounded-xl border border-border bg-surface p-5";
const button = "inline-flex items-center justify-center rounded-lg border border-border px-3 py-2 text-sm font-medium hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-50";
const primary = button + " bg-primary text-white hover:bg-primary/80";
const input = "w-full rounded-lg border border-border bg-transparent px-3 py-2 text-sm";
const contexts = [8192, 16384, 32768, 65536, 98304, 131072, 262144];

async function request(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error || "Le service Colab ne répond pas.");
  }
  return response;
}

function post(data, signal) {
  return request(endpoint, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data), signal });
}

function labels(value, unit = "") {
  return typeof value === "number" ? number.format(value) + unit : "—";
}

function readSource(value) {
  const text = value.trim();
  const link = text.match(/^https:\/\/huggingface\.co\/([\w.-]+\/[\w.-]+)(?:\/(?:blob|resolve)\/main\/([\w.-]+\.gguf))?\/?$/i);
  return { repo: link?.[1] || text, file: link?.[2] || "" };
}

function opencode(model, context) {
  return JSON.stringify({ providers: { weedoo9router: {
    package: "@opencode/ai/providers/openai-compatible", name: "Weedoo 9Router",
    settings: { baseURL: location.origin + "/v1", apiKey: "{env:WEEDOO_9ROUTER_API_KEY}" },
    models: { [model.route]: { name: model.name,
      capabilities: { tools: model.tools, input: ["text"], output: ["text"] },
      limit: { context, output: 4096 } } }
  } } }, null, 2);
}

async function streamText(response, display) {
  if (!response.body) throw new Error("Flux de réponse indisponible.");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "";
  let total = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      pending += value;
      const lines = pending.split(/\r?\n/);
      pending = lines.pop();
      for (const line of lines) {
        const payload = line.startsWith("data:") && line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        const event = JSON.parse(payload);
        if (event.error) throw new Error("Le flux 9Router a signalé une erreur.");
        total += event.choices?.[0]?.delta?.content || "";
      }
      display(total);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  if (!total.trim()) throw new Error("Le modèle n’a renvoyé aucun texte.");
}

function AddModel({ submit, busy }) {
  const [source, setSource] = useState("");
  const [filename, setFilename] = useState("");
  return <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={event => {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const { repo } = readSource(source);
    submit({ action: "add", repo, file: filename.trim(), name: values.get("name").trim(),
      id: values.get("id").trim(), context: Number(values.get("context")) });
  }}>
    <label className="grid gap-1 text-sm">Dépôt Hugging Face ou lien du GGUF
      <input required className={input} value={source} placeholder="auteur/dépôt" maxLength={512}
        onChange={event => {
          const value = event.target.value;
          setSource(value);
          const { file } = readSource(value);
          if (file) setFilename(file);
        }} />
    </label>
    <label className="grid gap-1 text-sm">Fichier GGUF
      <input required className={input} value={filename} onChange={event => setFilename(event.target.value)}
        placeholder="modele.Q4_K_M.gguf" maxLength={200} />
    </label>
    <label className="grid gap-1 text-sm">Nom affiché
      <input required name="name" className={input} maxLength={100} />
    </label>
    <label className="grid gap-1 text-sm">Identifiant de route
      <input required name="id" className={input} pattern="[a-z0-9][a-z0-9._:\\-]{0,79}"
        placeholder="mon-modele" maxLength={80} title="Minuscules, chiffres, points, tirets et deux-points" />
    </label>
    <label className="grid gap-1 text-sm">Contexte demandé
      <select name="context" className={input} defaultValue={8192}>
        {contexts.map(context => <option key={context} value={context}>{labels(context, " tokens")}</option>)}
      </select>
    </label>
    <div className="self-end"><button disabled={busy} className={primary}>Ajouter au catalogue</button></div>
  </form>;
}

function ModelCard({ model, active, busy, act, chooseTest }) {
  const ready = active?.route === model.route;
  const [selection, setSelection] = useState(null);
  const [snippet, setSnippet] = useState("");
  const context = selection ?? (ready ? active.context : model.context);
  const chosenCache = model.caches?.[context];

  return <article className={section}>
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div>
        <h3 className="text-base font-semibold">{model.name}</h3>
        <p className="mt-1 break-all text-xs text-text-muted">{model.route}</p>
      </div>
      <span className={"rounded-full px-2.5 py-1 text-xs " + (ready ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300" : "bg-black/5 text-text-muted dark:bg-white/10")}>
        {ready ? "Prêt · L4" : "Dans le catalogue"}
      </span>
    </div>
    <p className="mt-3 text-sm">{ready ? "Contexte actif · " + labels(active.context, " tokens") : "Contexte par défaut · " + labels(model.context, " tokens")}</p>
    <div className="mt-3 flex flex-wrap gap-2">
      <select aria-label={"Contexte pour " + model.name} className={input + " !w-auto"} value={context}
        onChange={event => setSelection(Number(event.target.value))}>
        {model.contexts.map(value => <option key={value} value={value}>{labels(value, " tokens")}</option>)}
      </select>
      {(!ready || context !== active.context) && <button className={primary} disabled={busy}
        onClick={() => act({ action: "start", id: model.id, context })}>{ready ? "Appliquer le contexte" : "Démarrer sur le L4"}</button>}
      {ready && <button className={button} disabled={busy} onClick={() => chooseTest(model)}>Tester en streaming</button>}
      <button className={button} onClick={async () => {
        const config = opencode(model, ready ? active.context : model.context);
        setSnippet(config);
        await navigator.clipboard?.writeText(config).catch(() => {});
      }}>Configuration OpenCode</button>
    </div>
    {snippet && <textarea className={input + " mt-3 font-mono"} aria-label="Configuration OpenCode" rows={8} readOnly value={snippet} />}
    <details className="mt-4 text-sm">
      <summary className="cursor-pointer font-medium">Avancé</summary>
      <dl className="mt-2 grid gap-1 break-all text-text-muted">
        <div>Fichier · {model.file}</div>
        <div>Révision · {model.revision || "—"}</div>
        <div>Poids · {labels(model.size ? Math.round(model.size / 1024 ** 2) : null, " Mio")}</div>
        <div>Cache KV · {chosenCache || "réglage du profil"}</div>
        <div>Appels d’outils · {model.tools ? "validés pour ce profil" : "non vérifiés"}</div>
      </dl>
      <div className="mt-3 flex flex-wrap gap-2">
        <button className={button} disabled={busy} onClick={() => act({ action: "register", id: model.id })}>Inscrire dans 9Router</button>
        <Link className={button} href="/dashboard/combos">Configurer un combo</Link>
        <Link className={button} href="/dashboard/endpoint">Gérer les clés</Link>
      </div>
    </details>
  </article>;
}

export default function HostedModelsPage() {
  const [state, setState] = useState(null);
  const [metrics, setMetrics] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [confirmation, setConfirmation] = useState(null);
  const [testModel, setTestModel] = useState(null);
  const [answer, setAnswer] = useState("");
  const [testing, setTesting] = useState(false);

  const refresh = useCallback(async () => {
    const response = await request(endpoint);
    setState(await response.json());
  }, []);

  useEffect(() => {
    let disposed = false;
    let timer;
    const poll = async () => {
      try {
        const response = await request(endpoint);
        const data = await response.json();
        if (!disposed) setState(data);
      } catch (cause) {
        if (!disposed) setError(cause.message);
      }
      if (!disposed) timer = setTimeout(poll, 6500);
    };
    void poll();
    return () => { disposed = true; clearTimeout(timer); };
  }, []);

  async function measure() {
    setError("");
    try {
      const response = await request(endpoint + "?metrics");
      setMetrics(await response.json());
    } catch (cause) { setError(cause.message); }
  }

  async function act(data) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await post(data);
      const result = await response.json();
      if (data.action === "add") {
        setShowAdd(false);
        setNotice(result.warning || "Modèle ajouté au catalogue 9Router.");
      } else if (data.action === "register") setNotice("Route inscrite dans le catalogue 9Router.");
      setConfirmation(null);
      await refresh();
      if (["stop", "stop-all"].includes(data.action)) setMetrics(null);
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }

  async function test(event) {
    event.preventDefault();
    setTesting(true);
    setAnswer("");
    setError("");
    try {
      const prompt = new FormData(event.currentTarget).get("prompt");
      await streamText(await post({ action: "test", id: testModel.id, prompt }), setAnswer);
    } catch (cause) { setError(cause.message); }
    finally { setTesting(false); }
  }

  const operation = state?.operation;
  const disabled = busy || operation?.running;
  const sessions = metrics?.sessions;
  const activeModel = state?.models.find(model => model.route === state.active?.route);
  const machine = metrics?.vm;

  return <main className="mx-auto max-w-6xl space-y-5 pb-8">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold">Modèles hébergés</h1>
        <p className="mt-1 text-sm text-text-muted">Déploie tes modèles sur Colab et utilise-les avec l’API 9Router.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Link href="/dashboard/providers" className={button}>Connecter un serveur</Link>
        <button className={primary} disabled={!state || disabled}
          onClick={() => setShowAdd(value => !value)}>{showAdd ? "Fermer l’ajout" : "Ajouter un modèle"}</button>
      </div>
    </header>
    {error && <p role="alert" className="rounded-lg bg-red-500/10 p-3 text-sm text-red-600 dark:text-red-300">{error}</p>}
    {notice && <p role="status" className="rounded-lg bg-emerald-500/10 p-3 text-sm">{notice}</p>}
    {!state && !error && <p role="status">Lecture de l’état Colab…</p>}
    {state?.googleConnected === false && <p className={section}>Le compte Google du contrôleur VPS doit être autorisé avant de démarrer Colab.</p>}
    {operation?.label && <section className={section} aria-live="polite">
      <span className="font-medium">{operation.label}</span> {operation.message && <span>· {operation.message}</span>}
      {operation.authorization && <div className="mt-2 flex flex-wrap gap-2">
        <a href={operation.authorization} target="_blank" rel="noreferrer" className={button}>Autoriser Drive dans Google</a>
        <button className={button} disabled={busy} onClick={() => act({ action: "resume" })}>Reprendre après l’autorisation</button>
      </div>}
    </section>}
    {showAdd && <section className={section}>
      <h2 className="font-semibold">Ajouter un modèle Hugging Face</h2>
      <p className="mt-1 text-sm text-text-muted">Un fichier GGUF texte public. L’ajout enregistre le profil avant tout démarrage.</p>
      <AddModel submit={act} busy={disabled} />
    </section>}
    {state && <section className={section}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">Session Colab</h2>
          <p className="mt-1 text-sm text-text-muted">{activeModel
            ? activeModel.name + " · L4 actif · " + labels(state.active.context, " tokens")
            : state.allocated ? "L4 alloué · aucun modèle prêt" : "Aucun modèle actif"}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className={button} onClick={measure}>Actualiser les mesures</button>
          {state.allocated && <button className={button} disabled={disabled}
            onClick={() => setConfirmation({ action: "stop", confirmed: true })}>Arrêter le L4</button>}
          {!!sessions?.length && <button className={button} disabled={disabled}
            onClick={() => setConfirmation({ action: "stop-all", endpoints: sessions.map(session => session.endpoint) })}>Arrêter toutes les sessions</button>}
        </div>
      </div>
      {metrics && <div className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
        <div>Solde · {labels(metrics.account?.balance, " unités")}</div>
        <div>Débit du compte · {labels(metrics.account?.rate_hourly, " unités/h")}</div>
        <div>Sessions · {labels(metrics.account?.assignments)}</div>
        <div>VRAM libre/total · {labels(machine?.vram_free_mib)} / {labels(machine?.vram_total_mib, " Mio")}</div>
        <div>RAM disponible · {labels(machine?.ram_available_mib, " Mio")}</div>
        <div>Disque libre · {labels(machine?.disk_free_mib, " Mio")}</div>
        <div>Charge GPU · {labels(machine?.gpu_pct, " %")}</div>
        <div>Température GPU · {labels(machine?.gpu_celsius, " °C")}</div>
        <div>Mesuré à {new Date(metrics.sampled_at * 1000).toLocaleTimeString("fr-FR")}</div>
      </div>}
    </section>}
    {confirmation && <section className={section} role="alertdialog" aria-label="Confirmer l’arrêt des sessions">
      <h2 className="font-semibold">{confirmation.action === "stop-all" ? "Arrêter toutes les sessions listées ?" : "Arrêter la session L4 ?"}</h2>
      {confirmation.action === "stop-all" && <ul className="my-2 list-inside list-disc text-sm">
        {sessions.map(session => <li key={session.endpoint}>{session.name} · {session.hardware} · {session.endpoint}</li>)}
      </ul>}
      <p className="mt-1 text-sm">Les fichiers sur Google Drive restent disponibles.</p>
      <div className="mt-3 flex gap-2">
        <button className={button} onClick={() => setConfirmation(null)}>Annuler</button>
        <button className={primary} disabled={disabled} onClick={() => act(confirmation)}>Confirmer l’arrêt</button>
      </div>
    </section>}
    {testModel && <section className={section}>
      <h2 className="font-semibold">Tester {testModel.name}</h2>
      <form onSubmit={test} className="mt-3 flex flex-wrap gap-2">
        <input name="prompt" required maxLength={4000} className={input + " flex-1"} aria-label="Message de test"
          defaultValue="Quel est le satellite naturel de la Terre ? Réponds en deux mots." />
        <button className={primary} disabled={testing || disabled}>Envoyer</button>
        <button type="button" className={button} disabled={testing} onClick={() => setTestModel(null)}>Fermer</button>
      </form>
      {(testing || answer) && <p className="mt-3 whitespace-pre-wrap text-sm" aria-live="polite">{answer || "En attente de la réponse…"}</p>}
    </section>}
    {!!state?.models.length && <section className="space-y-3">
      <h2 className="text-lg font-semibold">Catalogue Colab</h2>
      <div className="grid gap-3 lg:grid-cols-2">
        {state.models.map(model => <ModelCard key={model.id} model={model} active={state.active} busy={disabled} act={act}
          chooseTest={model => { setAnswer(""); setTestModel(model); }} />)}
      </div>
    </section>}
  </main>;
}
