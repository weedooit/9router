"use client";

import { useState } from "react";
import Button from "@/shared/components/Button";
import Input from "@/shared/components/Input";
import Select from "@/shared/components/Select";

const numbers = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 });

function hfRepo(value) {
  const text = value.trim();
  return text.match(/^https:\/\/huggingface\.co\/([\w.-]+\/[\w.-]+)(?:\/.*)?$/i)?.[1] || text;
}

function routeId(value) {
  return value.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[^a-z0-9]+/, "").slice(0, 80);
}

export default function Exl3Import({ submit, inspect, busy }) {
  const [source, setSource] = useState("");
  const [variants, setVariants] = useState([]);
  const [choice, setChoice] = useState("");
  const [folder, setFolder] = useState("");
  const [details, setDetails] = useState(null);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const variant = choice === "" ? null : variants[Number(choice)];
  const repo = hfRepo(source);
  const model = repo.split("/").at(-1);
  const suggestedId = routeId([model, variant?.name, folder.trim()].filter(Boolean).join("-"));
  const suggestedName = [model, variant?.name, folder.trim()].filter(Boolean).join(" · ").slice(0, 100);
  const disabled = busy || !!pending;

  async function load(action) {
    setError("");
    setDetails(null);
    setPending(action);
    try {
      if (action === "exl3-variants") {
        setVariants([]);
        setChoice("");
        const data = await inspect({ action, repo });
        setVariants(data.variants);
        setChoice(data.variants.length === 1 ? "0" : "");
        if (!data.variants.length) setError("Aucune variante trouvée dans ce dépôt.");
      } else {
        setDetails(await inspect({ action, repo, revision: variant.revision, folder: folder.trim() }));
      }
    } catch (cause) { setError(cause.message); }
    finally { setPending(""); }
  }

  return <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={event => {
    event.preventDefault();
    if (disabled || !details || !variant) return;
    const values = new FormData(event.currentTarget);
    submit({ action: "add", engine: "exl3", repo, revision: variant.revision, variant: variant.name,
      folder: folder.trim(), name: values.get("name").trim() || suggestedName,
      id: values.get("id").trim() || suggestedId, context: Number(values.get("context")) });
  }}>
    <div className="flex flex-wrap items-end gap-2 sm:col-span-2">
      <Input className="min-w-48 flex-1" id="exl3-source" label="Dépôt Hugging Face"
        required value={source} placeholder="auteur/dépôt" disabled={disabled} maxLength={512}
        onChange={event => { setSource(event.target.value); setVariants([]); setChoice(""); setFolder(""); setDetails(null); setError(""); }} />
      <Button type="button" variant="secondary" disabled={disabled || !source.trim()}
        loading={pending === "exl3-variants"} onClick={() => load("exl3-variants")}>Afficher les variantes</Button>
    </div>
    {variants.length > 0 && <>
      <Select label="Variante Hugging Face" aria-label="Variante Hugging Face"
        value={choice} disabled={disabled} options={variants.map((item, index) => ({
          value: String(index), label: item.name + (item.type === "tags" ? " (tag)" : ""),
        }))}
        onChange={event => { setChoice(event.target.value); setFolder(""); setDetails(null); setError(""); }} />
      <Input id="exl3-folder" label="Dossier de la variante (facultatif)" value={folder}
        placeholder="Laisser vide pour la racine" disabled={disabled} maxLength={256}
        onChange={event => { setFolder(event.target.value); setDetails(null); setError(""); }} />
      <div className="sm:col-span-2">
        <Button type="button" variant="secondary" disabled={disabled || !variant}
          loading={pending === "exl3-details"} onClick={() => load("exl3-details")}>Vérifier la variante</Button>
      </div>
    </>}
    {error && <p role="alert" className="text-sm text-red-600 dark:text-red-300 sm:col-span-2">{error}</p>}
    {details && <>
      <p role="status" className="text-sm text-text-muted sm:col-span-2">
        {typeof details.bits === "number" ? `${numbers.format(details.bits)} bpw · ` : ""}
        {numbers.format(details.size / 1e9)} Go · contexte maximal {numbers.format(details.max_context)} tokens
      </p>
      <Input id="exl3-name" label="Nom affiché" name="name" placeholder={suggestedName} maxLength={100} />
      <Input id="exl3-id" label="Identifiant de route" name="id" placeholder={suggestedId}
        pattern="[a-z0-9][a-z0-9._:\\-]{0,79}" maxLength={80} />
      <Input id="exl3-context" label="Contexte demandé (tokens)" name="context" type="number" required
        min={512} max={details.max_context} defaultValue={Math.min(8192, details.max_context)} />
      <div className="self-end"><Button type="submit" disabled={disabled}>Ajouter au catalogue</Button></div>
      <p className="text-sm text-text-muted sm:col-span-2">
        Au premier démarrage sur L4, 9Router sauvegarde les poids sur Drive et vérifie leur intégrité.
      </p>
    </>}
  </form>;
}
