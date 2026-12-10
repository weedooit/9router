"use client";

import { useState } from "react";
import Button from "@/shared/components/Button";
import Input from "@/shared/components/Input";
import Modal from "@/shared/components/Modal";
import Select from "@/shared/components/Select";

const gpus = ["L4", "T4", "G4", "A100", "H100"];
const highMemory = new Set(["T4", "A100", "H100"]);
const cacheOptions = ["q4_0", "q8_0", "f16"].map(value => ({ value, label: value }));
export const strataEffortLabels = {
  off: "Désactivée", low: "Faible", high: "Élevée", xhigh: "Très élevée",
};
const strataEffortOptions = Object.entries(strataEffortLabels).map(([value, label]) => ({ value, label }));
const formatter = new Intl.NumberFormat("fr-FR");
const options = values => values.map(value => ({ value, label: value }));

export default function ProfileEditor({ model, close, save }) {
  const exl3 = model.engine === "exl3";
  const strata = model.engine === "strata";
  const fixedHardware = exl3 || strata;
  const contextLimit = model.max_context ?? (exl3 ? model.context : 2097152);
  const fixedContext = exl3 && !model.max_context;
  const [name, setName] = useState(model.name);
  const [gpu, setGpu] = useState(model.gpu || "L4");
  const [high, setHigh] = useState(model.high_memory ?? false);
  const [effort, setEffort] = useState(model.effort ?? "high");
  const [settings, setSettings] = useState(() => model.contexts.map(context => ({
    context, cache: model.settings?.[context]?.cache ?? (model.legacy ? "legacy" : "q8_0"),
    output: model.settings?.[context]?.output ?? 4096, key: String(context),
  })));
  const [defaultKey, setDefaultKey] = useState(String(model.context));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  function field(key, name, value) {
    setSettings(items => items.map(item => item.key === key ? { ...item, [name]: value } : item));
  }

  async function submit(event) {
    event.preventDefault();
    const selected = settings.find(item => item.key === defaultKey);
    setSaving(true);
    setError("");
    try {
      await save({ action: "edit", id: model.id, name, gpu, high_memory: high,
        ...(strata && { effort }),
        context: Number(selected?.context), settings: settings.map(({ context, cache, output }) => ({
          context: Number(context), cache, output: Number(output),
        })) });
    } catch (cause) {
      setError(cause.message);
    } finally {
      setSaving(false);
    }
  }

  return <Modal isOpen title="Modifier le profil" size="full" onClose={() => !saving && close()}
    footer={<>
      <Button variant="ghost" onClick={close} disabled={saving}>Annuler</Button>
      <Button type="submit" form="edit-colab-profile" loading={saving}>Enregistrer le profil</Button>
    </>}>
    <form id="edit-colab-profile" onSubmit={submit} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Input id="profile-name" label="Nom affiché" value={name} maxLength={100} onChange={e => setName(e.target.value)} />
        <Select label="GPU Colab" aria-label="GPU Colab" value={gpu} options={options(fixedHardware ? ["L4"] : gpus)} disabled={fixedHardware}
          onChange={e => { setGpu(e.target.value); if (!highMemory.has(e.target.value)) setHigh(false); }} />
        <Select label="Mémoire de la VM" aria-label="Mémoire de la VM" value={high ? "high" : "standard"} disabled={fixedHardware}
          onChange={e => setHigh(e.target.value === "high")}
          options={[{ value: "standard", label: "Standard" }, ...(highMemory.has(gpu) ? [{ value: "high", label: "Haute RAM" }] : [])]} />
      </div>
      {strata && <Select label="Réflexion Strata" aria-label="Réflexion Strata"
        value={effort} onChange={e => setEffort(e.target.value)} options={strataEffortOptions} />}
      <p className="break-all text-xs text-text-muted">{model.route} · {model.file}</p>
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">Contextes et sortie</h3>
        <Button type="button" variant="secondary" icon="add" disabled={fixedContext || settings.length >= 12} onClick={() => {
          const next = [131072, 65536, 262144, 32768, 8192].find(value => value <= contextLimit && !settings.some(item => Number(item.context) === value));
          setSettings(items => [...items, { context: next ?? "", cache: exl3 ? "q4" : model.legacy ? "legacy" : "q4_0",
            output: 4096, key: crypto.randomUUID() }]);
        }}>Ajouter un contexte</Button>
      </div>
      {settings.map((item, index) => <div key={item.key} className="grid items-end gap-2 rounded-lg bg-surface-2 p-3 sm:grid-cols-[1fr_1fr_1fr_auto]">
        <Input id={`profile-context-${index}`} label={`Contexte ${index + 1} (tokens)`} type="number" min={512} max={contextLimit} disabled={fixedContext}
          value={item.context} onChange={e => field(item.key, "context", e.target.value)} />
        <Select label={`Cache KV ${index + 1}`} aria-label={`Cache KV ${index + 1}`} value={item.cache}
          onChange={e => field(item.key, "cache", e.target.value)}
          disabled={fixedHardware} options={exl3 ? [{ value: "q4", label: "Q4 (EXL3)" }]
            : strata ? [{ value: "q4_0", label: "Q4_0 (Strata)" }]
            : model.legacy ? [{ value: "legacy", label: "Cache du moteur d’origine" }] : cacheOptions} />
        <Input id={`profile-output-${index}`} label={`Sortie max. ${index + 1} (tokens)`} type="number" min={1} max={Number(item.context) - 1}
          value={item.output} onChange={e => field(item.key, "output", e.target.value)} />
        <Button type="button" variant="ghost" size="sm" icon="delete" aria-label={`Supprimer le contexte ${index + 1}`}
          disabled={settings.length === 1} onClick={() => {
            if (defaultKey === item.key) setDefaultKey(settings.find(entry => entry.key !== item.key).key);
            setSettings(items => items.filter(entry => entry.key !== item.key));
          }} />
      </div>)}
      <Select label="Contexte par défaut" aria-label="Contexte par défaut" value={defaultKey}
        onChange={e => setDefaultKey(e.target.value)} options={settings.map(item => ({
          value: item.key, label: item.context ? formatter.format(Number(item.context)) + " tokens" : "Contexte à renseigner",
        }))} />
      <p className="text-sm text-text-muted">Le profil enregistré s’appliquera au prochain démarrage ou changement de réglage.</p>
      {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
    </form>
  </Modal>;
}
