"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import Badge from "@/shared/components/Badge";
import Button from "@/shared/components/Button";
import Card from "@/shared/components/Card";
import Input from "@/shared/components/Input";
import ManualConfigModal from "@/shared/components/ManualConfigModal";
import Modal from "@/shared/components/Modal";
import Select from "@/shared/components/Select";
import { COLAB_PROVIDER_ALIAS, COLAB_PROVIDER_NAME } from "@/shared/constants/hostedModels";
import ProfileEditor, { strataEffortLabels } from "./ProfileEditor";
import Exl3Import from "./Exl3Import";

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

function StartupStatus({ operation, busy, resume }) {
  if (!operation?.label || (!operation.running && !operation.failed)) return null;
  const { progress, authorization, failed } = operation;
  const label = authorization ? "Autorisation Google Drive requise"
    : progress?.label || operation.message || operation.label;
  const hasBytes = typeof progress?.done === "number" && progress.total > 0;
  const percent = hasBytes ? Math.floor(progress.done * 100 / progress.total) : null;
  const gigabytes = bytes => labels(Math.round(bytes / 10 ** 7) / 100, " Go");

  return <Card padding="sm" role={failed ? "alert" : "status"}>
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 className="font-semibold">{failed ? "Opération interrompue" : label}</h2>
      {hasBytes && !failed && !authorization && <span className="text-sm tabular-nums text-text-muted">
        {gigabytes(progress.done)} / {gigabytes(progress.total)} · {percent} %
      </span>}
    </div>
    {operation.target && <p className="mt-1 text-sm text-text-muted">{operation.target}</p>}
    {operation.running && !authorization && <div role="progressbar" aria-label={label}
      aria-valuenow={percent ?? undefined} className="mt-3 h-2 overflow-hidden rounded-full bg-surface-2">
      <div className={"h-full rounded-full bg-primary" + (percent === null ? " w-1/3 motion-safe:animate-pulse" : "")}
        style={percent === null ? undefined : { width: percent + "%" }} />
    </div>}
    {failed && <p className="mt-2 text-sm text-red-600 dark:text-red-300">
      {progress?.label && <span>{progress.label}. </span>}{operation.message}
    </p>}
    {authorization && <div className="mt-3 flex flex-wrap items-center gap-3">
      <a href={authorization} target="_blank" rel="noreferrer" className={linkStyle}>Autoriser Drive dans Google</a>
      <Button variant="secondary" disabled={busy} onClick={resume}>Reprendre après l’autorisation</Button>
    </div>}
  </Card>;
}

function readSource(value) {
  const text = value.trim();
  const link = text.match(/^https:\/\/huggingface\.co\/([\w.-]+\/[\w.-]+)(?:\/(?:blob|resolve)\/main\/((?:[\w.-]+\/)*[\w.-]+\.gguf))?\/?$/i);
  return { repo: link?.[1] || text, file: link?.[2] || "" };
}

function opencodeConfig(origin) {
  return JSON.stringify({
    plugins: ["opencode-models-discovery@2.4.2"],
    providers: {
      weedoo9router: {
        name: "Weedoo 9Router",
        package: "@opencode/ai/providers/openai-compatible",
        settings: {
          baseURL: origin + "/v1",
          modelsDiscovery: {
            enabled: true,
            modelInfoFormat: "omniroute",
            smartModelName: true,
            models: {
              includeRegex: ["^" + COLAB_PROVIDER_ALIAS + "/"],
              excludeBy: [{ field: "max_output_tokens", equals: null }],
            },
          },
        },
      },
    },
  }, null, 2);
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

function AddModel({ submit, busy, engine }) {
  const [source, setSource] = useState("");
  const [filename, setFilename] = useState("");
  return <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={event => {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const { repo } = readSource(source);
    submit({ action: "add", engine, repo, file: filename.trim(), name: values.get("name").trim(),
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
    <Input id="hosted-file" label="Fichier GGUF ou un de ses fragments" required value={filename}
      onChange={event => setFilename(event.target.value)} placeholder="variante/modele-00001-of-00002.gguf" maxLength={512} />
    <Input id="hosted-name" label="Nom affiché" required name="name" maxLength={100} />
    <Input id="hosted-id" label="Identifiant de route" required name="id"
      pattern="[a-z0-9][a-z0-9._:\-]{0,79}" placeholder="mon-modele" maxLength={80}
      title="Minuscules, chiffres, points, tirets et deux-points" />
    <Input id="hosted-context" label="Contexte demandé (tokens)" name="context" type="number" min={512} max={2097152} defaultValue={engine === "strata" ? 262144 : 8192} />
    <div className="self-end"><Button type="submit" disabled={busy}>Ajouter au catalogue</Button></div>
  </form>;
}

function ModelCard({ model, active, busy, act, chooseTest, edit }) {
  const ready = active?.route === model.route;
  const [selection, setSelection] = useState(null);
  const [compatibility, setCompatibility] = useState(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState("");
  const context = model.contexts.includes(selection) ? selection
    : ready && model.contexts.includes(active.context) ? active.context : model.context;
  const chosenCache = model.settings?.[context]?.cache;
  const result = compatibility?.context === context && compatibility.cache === chosenCache &&
    compatibility.gpu === model.gpu ? compatibility.data : null;
  const apply = () => act({ action: "start", id: model.id, context });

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

  return <Card role="article" padding="sm">
    <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-base font-semibold">{model.name}</h3>
          {ready && <Badge variant="success" dot>Actif · {active.gpu || model.gpu || "Colab"}</Badge>}
        </div>
        <p className="mt-1 break-all text-xs text-text-muted">{model.route}</p>
      </div>
      <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
        <Select aria-label={"Contexte pour " + model.name} value={context} disabled={busy}
          onChange={event => setSelection(Number(event.target.value))}
          options={model.contexts.map(value => ({ value, label: labels(value, " tokens") }))} />
        {ready && context === active.context
          ? <Button disabled={busy} onClick={() => chooseTest(model)}>Tester en streaming</Button>
          : <Button disabled={busy || result?.status === "blocked"} onClick={apply}>
            {ready ? "Appliquer le contexte" : "Démarrer"}
          </Button>}
      </div>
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
    <details className="mt-3 text-sm">
      <summary className="cursor-pointer text-text-muted">Réglages et détails</summary>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="secondary" icon="tune" disabled={busy} onClick={edit}>Modifier le profil</Button>
        <Button variant="secondary" loading={checking} disabled={busy} onClick={check}>Vérifier la compatibilité</Button>
        {ready && context === active.context && context >= 2176 && <Button variant="secondary" disabled={busy}
          onClick={() => act({ action: "benchmark", id: model.id, context })}>Mesurer les performances</Button>}
        {ready && <Button variant="secondary" disabled={busy}
          onClick={() => act({ action: "verify-tools", id: model.id, context: active.context })}>Vérifier les outils</Button>}
        {ready && context !== active.context && <Button variant="secondary" disabled={busy}
          onClick={() => chooseTest(model)}>Tester le contexte actif</Button>}
        {ready && context === active.context && <Button variant="secondary" disabled={busy || result?.status === "blocked"}
          onClick={apply}>Appliquer les réglages</Button>}
      </div>
      {!!model.benchmarks?.length && <details className="mt-4">
        <summary className="cursor-pointer font-medium">Résultats des benchmarks ({model.benchmarks.length})</summary>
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
      <dl className="mt-2 grid gap-1 break-all text-text-muted">
        <div>Moteur · {model.engine === "strata" ? "Strata" : model.engine === "exl3" ? "EXL3" : "llama.cpp"}</div>
        <div>Fichier · {model.file}{model.shards > 1 ? ` · ${model.shards} fichiers` : ""}</div>
        {model.variant && <div>Variante · {model.variant}{model.folder ? " / " + model.folder : ""}</div>}
        <div>Révision · {model.revision || "—"}</div>
        <div>Poids · {labels(model.size ? Math.round(model.size / 1024 ** 2) : null, " Mio")}</div>
        <div>Cache KV · {chosenCache || "réglage du profil"}</div>
        {model.effort && <div>Réflexion Strata · {strataEffortLabels[model.effort]}
          {ready && active.effort !== model.effort && " · à appliquer"}</div>}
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
  const [format, setFormat] = useState("gguf");
  const [showOpenCode, setShowOpenCode] = useState(false);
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
      let running = false;
      try {
        const response = await request(endpoint);
        const data = await response.json();
        running = data.operation?.running;
        if (!disposed) setState(data);
      } catch (cause) {
        if (!disposed) setError(cause.message);
      }
      if (!disposed) timer = setTimeout(poll, running ? 2000 : 6500);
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
  const isSwitching = operation?.running && ["load", "route"].includes(operation.progress?.stage);
  const sessions = metrics?.sessions;
  const activeModel = state?.models.find(model => model.route === state.active?.route);
  const models = activeModel ? [activeModel, ...state.models.filter(model => model.id !== activeModel.id)] : state?.models;
  const machine = metrics?.vm;

  return <div className="mx-auto max-w-5xl space-y-4 pb-8">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold">Modèles hébergés</h1>
        <p className="mt-1 text-sm text-text-muted">Un modèle à la fois, via le fournisseur <Link href="/dashboard/providers"
          className="text-primary hover:underline">{COLAB_PROVIDER_NAME}</Link>.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={() => setShowOpenCode(true)}>Configuration OpenCode</Button>
        <Button disabled={!state || disabled}
          onClick={() => setShowAdd(value => !value)}>{showAdd ? "Fermer l’ajout" : "Ajouter un modèle"}</Button>
      </div>
    </header>
    {showOpenCode && <ManualConfigModal isOpen onClose={() => setShowOpenCode(false)}
      title="Configuration OpenCode 2"
      configs={[{ filename: "opencode.jsonc · Ajouter à la configuration existante", content: opencodeConfig(location.origin) }]} />}
    {error && <p role="alert" className="rounded-lg bg-red-500/10 p-3 text-sm text-red-600 dark:text-red-300">{error}</p>}
    {notice && <p role="status" className="rounded-lg bg-emerald-500/10 p-3 text-sm">{notice}</p>}
    {!state && !error && <p role="status">Lecture de l’état Colab…</p>}
    {state?.googleConnected === false && <Card>Le compte Google du contrôleur VPS doit être autorisé avant de démarrer Colab.</Card>}
    <StartupStatus operation={operation} busy={busy} resume={() => act({ action: "resume" })} />
    {showAdd && <Card>
      <h2 className="font-semibold">Ajouter un modèle Hugging Face</h2>
      <Select className="mt-3 max-w-xs" label="Moteur d’inférence" aria-label="Moteur d’inférence"
        value={format} disabled={disabled} onChange={event => setFormat(event.target.value)}
        options={[{ value: "gguf", label: "llama.cpp (GGUF)" }, { value: "strata", label: "Strata (GGUF)" }, { value: "exl3", label: "EXL3" }]} />
      {format === "exl3"
        ? <Exl3Import submit={act} inspect={async data => (await post(data)).json()} busy={disabled} />
        : <AddModel key={format} submit={act} busy={disabled} engine={format === "strata" ? "strata" : "llama.cpp"} />}
    </Card>}
    {state && <Card padding="sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">Session Colab</h2>
          <p className="mt-1 text-sm text-text-muted">{isSwitching ? "Changement de modèle en cours" : activeModel
            ? (state.active.gpu || activeModel.gpu || "Colab") + " · " + labels(state.active.context, " tokens actifs")
            : state.allocated ? "VM Colab allouée · aucun modèle prêt" : "Aucun modèle actif"}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {state.allocated && <Button variant="secondary" disabled={disabled}
            onClick={() => setConfirmation({ action: "stop", confirmed: true })}>{state.active?.gpu && state.active.gpu !== "L4" ? "Arrêter la VM Colab" : "Arrêter le L4"}</Button>}
        </div>
      </div>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-text-muted">Mesures et sessions</summary>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="secondary" onClick={measure}>Actualiser les mesures</Button>
          {!!sessions?.length && <Button variant="secondary" disabled={disabled}
            onClick={() => setConfirmation({ action: "stop-all", endpoints: sessions.map(session => session.endpoint) })}>Arrêter toutes les sessions</Button>}
        </div>
        {metrics && <div className="mt-3 grid gap-2 sm:grid-cols-3">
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
      </details>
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
    {!!models?.length && <section className="space-y-3">
      <h2 className="text-lg font-semibold">Catalogue Colab</h2>
      <div className="grid gap-2">
        {models.map(model => <ModelCard key={model.id} model={model} active={isSwitching ? null : state.active} busy={disabled} act={act} edit={() => setEditing(model)}
          chooseTest={model => { setAnswer(""); setTestModel(model); }} />)}
      </div>
    </section>}
  </div>;
}
