"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import Badge from "@/shared/components/Badge";
import Button from "@/shared/components/Button";
import Card from "@/shared/components/Card";
import Input from "@/shared/components/Input";
import Modal from "@/shared/components/Modal";
import Select from "@/shared/components/Select";
import ProfileEditor from "./ProfileEditor";

const endpoint = "/api/hosted-models";
const number = new Intl.NumberFormat("fr-FR");
const linkStyle = "inline-flex items-center text-sm font-medium text-brand-600 hover:underline dark:text-brand-300";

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
      limit: { context, output: model.settings?.[context]?.output ?? 4096 } } }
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
    <Input id="hosted-source" label="Dépôt Hugging Face ou lien du GGUF"
      required value={source} placeholder="auteur/dépôt" maxLength={512}
      onChange={event => {
        const value = event.target.value;
        setSource(value);
        const { file } = readSource(value);
        if (file) setFilename(file);
      }} />
    <Input id="hosted-file" label="Fichier GGUF" required value={filename}
      onChange={event => setFilename(event.target.value)} placeholder="modele.Q4_K_M.gguf" maxLength={200} />
    <Input id="hosted-name" label="Nom affiché" required name="name" maxLength={100} />
    <Input id="hosted-id" label="Identifiant de route" required name="id"
      pattern="[a-z0-9][a-z0-9._:\-]{0,79}" placeholder="mon-modele" maxLength={80}
      title="Minuscules, chiffres, points, tirets et deux-points" />
    <Input id="hosted-context" label="Contexte demandé (tokens)" name="context" type="number" min={512} max={2097152} defaultValue={8192} />
    <div className="self-end"><Button type="submit" disabled={busy}>Ajouter au catalogue</Button></div>
  </form>;
}

function ModelCard({ model, active, busy, act, chooseTest, edit }) {
  const ready = active?.route === model.route;
  const [selection, setSelection] = useState(null);
  const [snippet, setSnippet] = useState("");
  const [compatibility, setCompatibility] = useState(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState("");
  const context = model.contexts.includes(selection) ? selection
    : ready && model.contexts.includes(active.context) ? active.context : model.context;
  const chosenCache = model.settings?.[context]?.cache;
  const result = compatibility?.context === context && compatibility.cache === chosenCache &&
    compatibility.gpu === model.gpu ? compatibility.data : null;

  async function check() {
    setChecking(true);
    setCheckError("");
    setCompatibility(null);
    try {
      const response = await post({ action: "preflight", id: model.id, context });
      setCompatibility({ context, cache: chosenCache, gpu: model.gpu, data: await response.json() });
    } catch (cause) { setCheckError(cause.message); }
    finally { setChecking(false); }
  }

  return <Card role="article">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div>
        <h3 className="text-base font-semibold">{model.name}</h3>
        <p className="mt-1 break-all text-xs text-text-muted">{model.route}</p>
      </div>
      <Badge variant={ready ? "success" : "default"} dot>{ready ? "Prêt · " + (active.gpu || model.gpu || "Colab") : "Dans le catalogue"}</Badge>
    </div>
    <p className="mt-3 text-sm">{ready ? "Contexte actif · " + labels(active.context, " tokens") : "Contexte par défaut · " + labels(model.context, " tokens")}</p>
    <div className="mt-3 flex flex-wrap gap-2">
      <Select aria-label={"Contexte pour " + model.name} value={context}
        onChange={event => setSelection(Number(event.target.value))}
        options={model.contexts.map(value => ({ value, label: labels(value, " tokens") }))} />
      <Button disabled={busy || result?.status === "blocked"}
        onClick={() => act({ action: "start", id: model.id, context })}>{ready ? "Appliquer le contexte" : "Démarrer sur le " + (model.gpu || "L4")}</Button>
      <Button variant="secondary" icon="tune" disabled={busy} onClick={edit}>Modifier le profil</Button>
      <Button variant="secondary" loading={checking} disabled={busy} onClick={check}>Vérifier la compatibilité</Button>
      {ready && <Button variant="secondary" disabled={busy} onClick={() => chooseTest(model)}>Tester en streaming</Button>}
      {ready && context === active.context && context >= 2176 && <Button variant="secondary" disabled={busy}
        onClick={() => act({ action: "benchmark", id: model.id, context })}>Mesurer les performances</Button>}
      <Button variant="secondary" onClick={async () => {
        const config = opencode(model, ready ? active.context : model.context);
        setSnippet(config);
        await navigator.clipboard?.writeText(config).catch(() => {});
      }}>Configuration OpenCode</Button>
    </div>
    {checkError && <p role="alert" className="mt-3 text-sm text-red-500">{checkError}</p>}
    {result && <Card.Section className="mt-3 text-sm" aria-live="polite">
      <Badge variant={result.status === "blocked" ? "error" : result.status === "estimated_fit" ? "success" : "warning"}>
        {{ blocked: "Incompatible", estimated_fit: "Compatible selon l’estimation", uncertain: "Compatibilité à confirmer" }[result.status]}
      </Badge>
      <p className="mt-2">{result.messages.join(" ")}</p>
      <p className="mt-2 text-text-muted">
        Poids {labels(result.weights_mib, " Mio")} · KV {labels(result.kv_mib, " Mio")} ·
        total estimé {labels(result.estimated_mib, " Mio")} · VRAM {result.measured_budget ? "mesurée" : "de référence"} {labels(result.budget_mib, " Mio")}
      </p>
      <p className="mt-1 text-text-muted">RAM disponible {labels(result.ram_available_mib, " Mio")} · disque libre {labels(result.disk_free_mib, " Mio")}</p>
    </Card.Section>}
    {!!model.benchmarks?.length && <details className="mt-4">
      <summary className="cursor-pointer text-sm font-medium">Résultats des benchmarks ({model.benchmarks.length})</summary>
      <p className="mt-2 text-xs text-text-muted">Médiane de 3 essais de 2 048 tokens en entrée et jusqu’à 128 en sortie. Pic de VRAM échantillonné pendant l’inférence sur la VM.</p>
      <div className="overflow-x-auto">
        <table className="mt-2 w-full border-collapse text-left text-xs">
          <thead className="text-text-muted"><tr>
            {["Contexte", "GPU / cache", "1er token", "Tok/s", "Total", "Pic VRAM"].map(label => <th key={label} scope="col" className="px-2 py-1">{label}</th>)}
          </tr></thead>
          <tbody>{model.benchmarks.map(row => <tr key={row.timestamp + ":" + row.context} className="border-t border-border-subtle">
            <td className="px-2 py-1">{labels(row.context)}</td><td className="px-2 py-1">{row.gpu} / {row.cache}</td>
            <td className="px-2 py-1">{labels(row.first_ms, " ms")}</td>
            <td className="px-2 py-1">{labels(row.tokens_per_second)}</td>
            <td className="px-2 py-1">{labels(row.total_ms / 1000, " s")}</td>
            <td className="px-2 py-1">{labels(row.peak_mib, " Mio")}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </details>}
    {snippet && <textarea className="mt-3 w-full rounded-lg bg-surface-2 p-3 font-mono text-xs text-text-main" aria-label="Configuration OpenCode" rows={8} readOnly value={snippet} />}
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
        <Button variant="secondary" disabled={busy} onClick={() => act({ action: "register", id: model.id })}>Inscrire dans 9Router</Button>
        <Link className={linkStyle} href="/dashboard/combos">Configurer un combo</Link>
        <Link className={linkStyle} href="/dashboard/endpoint">Gérer les clés</Link>
      </div>
    </details>
  </Card>;
}

export default function HostedModelsPage() {
  const [state, setState] = useState(null);
  const [metrics, setMetrics] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [confirmation, setConfirmation] = useState(null);
  const [editing, setEditing] = useState(null);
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

  async function saveProfile(data) {
    await post(data);
    setEditing(null);
    setNotice("Profil enregistré.");
    await refresh();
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

  return <div className="mx-auto max-w-6xl space-y-5 pb-8">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold">Modèles hébergés</h1>
        <p className="mt-1 text-sm text-text-muted">Déploie tes modèles sur Colab et utilise-les avec l’API 9Router.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Link href="/dashboard/providers" className={linkStyle}>Connecter un serveur</Link>
        <Button disabled={!state || disabled}
          onClick={() => setShowAdd(value => !value)}>{showAdd ? "Fermer l’ajout" : "Ajouter un modèle"}</Button>
      </div>
    </header>
    {error && <p role="alert" className="rounded-lg bg-red-500/10 p-3 text-sm text-red-600 dark:text-red-300">{error}</p>}
    {notice && <p role="status" className="rounded-lg bg-emerald-500/10 p-3 text-sm">{notice}</p>}
    {!state && !error && <p role="status">Lecture de l’état Colab…</p>}
    {state?.googleConnected === false && <Card>Le compte Google du contrôleur VPS doit être autorisé avant de démarrer Colab.</Card>}
    {operation?.label && <Card aria-live="polite">
      <span className="font-medium">{operation.label}</span> {operation.message && <span>· {operation.message}</span>}
      {operation.authorization && <div className="mt-2 flex flex-wrap gap-2">
        <a href={operation.authorization} target="_blank" rel="noreferrer" className={linkStyle}>Autoriser Drive dans Google</a>
        <Button variant="secondary" disabled={busy} onClick={() => act({ action: "resume" })}>Reprendre après l’autorisation</Button>
      </div>}
    </Card>}
    {showAdd && <Card>
      <h2 className="font-semibold">Ajouter un modèle Hugging Face</h2>
      <p className="mt-1 text-sm text-text-muted">Un fichier GGUF texte public. L’ajout enregistre le profil avant tout démarrage.</p>
      <AddModel submit={act} busy={disabled} />
    </Card>}
    {state && <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">Session Colab</h2>
          <p className="mt-1 text-sm text-text-muted">{activeModel
            ? activeModel.name + " · " + (state.active.gpu || activeModel.gpu || "Colab") + " actif · " + labels(state.active.context, " tokens")
            : state.allocated ? "VM Colab allouée · aucun modèle prêt" : "Aucun modèle actif"}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={measure}>Actualiser les mesures</Button>
          {state.allocated && <Button variant="secondary" disabled={disabled}
            onClick={() => setConfirmation({ action: "stop", confirmed: true })}>{state.active?.gpu && state.active.gpu !== "L4" ? "Arrêter la VM Colab" : "Arrêter le L4"}</Button>}
          {!!sessions?.length && <Button variant="secondary" disabled={disabled}
            onClick={() => setConfirmation({ action: "stop-all", endpoints: sessions.map(session => session.endpoint) })}>Arrêter toutes les sessions</Button>}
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
    </Card>}
    {editing && <ProfileEditor model={editing} close={() => setEditing(null)} save={saveProfile} />}
    <Modal isOpen={Boolean(confirmation)} onClose={() => setConfirmation(null)}
      title={confirmation?.action === "stop-all" ? "Arrêter toutes les sessions listées ?" : "Arrêter la session L4 ?"}
      footer={<>
        <Button variant="ghost" onClick={() => setConfirmation(null)}>Annuler</Button>
        <Button variant="danger" disabled={disabled} onClick={() => act(confirmation)}>Confirmer l’arrêt</Button>
      </>}>
      {confirmation?.action === "stop-all" && <ul className="mb-3 list-inside list-disc text-sm">
        {sessions.filter(session => confirmation.endpoints.includes(session.endpoint)).map(session =>
          <li key={session.endpoint}>{session.name} · {session.hardware} · {session.endpoint}</li>)}
      </ul>}
      <p className="text-sm text-text-muted">Les fichiers sur Google Drive restent disponibles.</p>
    </Modal>
    {testModel && <Card>
      <h2 className="font-semibold">Tester {testModel.name}</h2>
      <form onSubmit={test} className="mt-3 flex flex-wrap gap-2">
        <Input name="prompt" required maxLength={4000} className="flex-1" aria-label="Message de test"
          defaultValue="Quel est le satellite naturel de la Terre ? Réponds en deux mots." />
        <Button type="submit" disabled={testing || disabled}>Envoyer</Button>
        <Button type="button" variant="secondary" disabled={testing} onClick={() => setTestModel(null)}>Fermer</Button>
      </form>
      {(testing || answer) && <p className="mt-3 whitespace-pre-wrap text-sm" aria-live="polite">{answer || "En attente de la réponse…"}</p>}
    </Card>}
    {!!state?.models.length && <section className="space-y-3">
      <h2 className="text-lg font-semibold">Catalogue Colab</h2>
      <div className="grid gap-3 lg:grid-cols-2">
        {state.models.map(model => <ModelCard key={model.id} model={model} active={state.active} busy={disabled} act={act} edit={() => setEditing(model)}
          chooseTest={model => { setAnswer(""); setTestModel(model); }} />)}
      </div>
    </section>}
  </div>;
}
