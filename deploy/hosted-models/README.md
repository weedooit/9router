# Modèles hébergés en recette

La page est accessible dans **Modèles hébergés** après connexion au
tableau de bord 9Router. Une clé API d’inférence ne permet pas de piloter Colab.
Le [guide HP](../../docs/modeles-heberges-hp.md) décrit l’utilisation sous
Windows et dans OpenCode.

## Contrôleur privé

Installer `controller.py` sur le VPS qui héberge déjà le programme
`~/.local/bin/weedoo-qwen4` et les autorisations Google du compte de recette.
Le service s’exécute sous le même compte système et réutilise les sessions,
les modèles et les réglages existants. L’application 9Router communique
exclusivement par socket Unix. Le répertoire de socket est monté dans le
volume de données de 9Router à `/app/data/hosted-models`. Configurer
`HOSTED_MODELS_SOCKET` si le point de montage est différent.

Le répertoire du socket doit être accessible en écriture par le contrôleur
et par le groupe dédié du processus 9Router. Utiliser le bit setgid sur ce
répertoire pour que le socket hérite du bon groupe. Démarrer le programme
avec un chemin relatif au répertoire comme `--socket control.sock`,
pour respecter la limite de longueur des sockets Unix. Garder ce service
actif avec le gestionnaire de services du VPS. L’accès au socket autorise
l’administration de Colab et doit rester réservé à ces deux processus.

## Importer un modèle EXL3

Dans **Modèles hébergés → Ajouter un modèle**, choisis **EXL3**. Saisis un
dépôt public Hugging Face, affiche les variantes et choisis une branche
ou un tag. Si les poids sont dans un sous-dossier de cette variante,
renseigne son chemin relatif. **Vérifier la variante** affiche la taille
des poids et le contexte annoncé par le modèle. Choisis le contexte et
ajoute le profil au catalogue.

**Vérifier la compatibilité**, dans les détails du profil, estime la
mémoire requise sur le L4. **Démarrer** télécharge les fichiers à la
révision épinglée, vérifie leurs empreintes, puis sauvegarde les poids sur
Drive avant le chargement. La page affiche la progression. Une nouvelle
VM retrouve les poids sur Drive. **Tester en streaming** vérifie la
route après le démarrage.

## Importer un GGUF fractionné ou choisir Strata

Dans **Ajouter un modèle**, sélectionne **Strata (GGUF)** ou **llama.cpp
(GGUF)**. Colle le lien Hugging Face vers un fragment ou saisis le dépôt
et le chemin du fichier dans le dépôt (dossier de variante compris).
Le contrôleur résout les autres fragments, épingle la révision et vérifie
le SHA-256 de chaque fichier avant sauvegarde sur Drive. Le profil
démarre sur le L4 standard avec Strata et un cache KV Q4_0. Strata
doit reconnaître l’architecture et la quantification de la variante.

Dans **Modifier le profil**, règle **Réflexion Strata**. Ce niveau
s’applique par défaut aux requêtes après **Appliquer les réglages** ou
**Démarrer**. Les tokens de réflexion comptent dans la limite de sortie.
Après une actualisation du catalogue OpenCode, les variantes Strata
`none`, `low`, `high` et `xhigh` permettent de choisir le niveau pour
une requête. Sans variante explicite, Strata utilise le niveau du profil.

## Recette

1. Vérifier le L4 actif et le contexte effectif du profil existant.
2. Ajouter un GGUF public via **Ajouter un modèle**. Le formulaire accepte
   un lien Hugging Face vers un fichier sur `main` ou un dépôt et un fichier
   saisis séparément. L’import enregistre les métadonnées et inscrit la
   route dans 9Router sans démarrer de VM ni charger le modèle.
3. Utiliser **Tester en streaming** sur le profil actif. Les autorisations
   d’inférence et les combos restent gérés par les écrans natifs 9Router.
4. Pour tester l’arrêt groupé, actualiser les mesures et vérifier la liste
   dans la confirmation. Réserver la confirmation effective aux sessions
   qu’il est prévu de libérer.
5. Si le conteneur 9Router est recréé, rattacher le relais à son nouveau
   namespace réseau en redemandant le modèle et le contexte déjà actifs.
   Vérifier le GPU, le contexte et le routage après rattachement.

La première intégration réutilise l’autorisation Colab existante sur le VPS.
Si un démarrage nécessite une nouvelle autorisation Drive, la page expose
le lien Google et l’action **Reprendre après l’autorisation**. Renouveler
l’autorisation initiale du compte avec le programme existant si nécessaire.

## Profils et performances

**Modifier le profil** enregistre le GPU, la variante mémoire et les contextes
du modèle sur le VPS. Chaque contexte a son propre cache KV et une limite de
sortie pour la configuration OpenCode. Les fichiers et l’identifiant de route
sont épinglés à l’import. Enregistrer un profil seul laisse la session en cours
dans son état actuel.

Sélectionne un contexte puis clique sur **Vérifier la compatibilité**. La page
affiche les poids, le cache KV estimé si le GGUF fournit les métadonnées
nécessaires, la VRAM de référence ou mesurée et les ressources disponibles.
Une incompatibilité connue bloque le démarrage. Une estimation incertaine exige
une mesure réelle. Le matériel disponible dépend du compte et de Colab.

Clique sur **Mesurer les performances** après avoir appliqué le contexte.
Le benchmark se fait en local sur la VM et enregistre la médiane de trois
essais à 2 048 tokens d’entrée, ainsi que le pic de VRAM échantillonné pendant
ces essais. Utilise **Tester en streaming** pour vérifier séparément 9Router.

## Connecter OpenCode sur Windows, macOS ou Linux

Dans **Modèles hébergés**, ouvre **Configuration OpenCode** et ajoute les
entrées `plugins` et `providers.weedoo9router` à ton `opencode.jsonc`
global ou à celui de ton projet. Garde les autres entrées de ta configuration.
Si tu utilisais l’ancien script, retire son fichier généré `.opencode/opencode.jsonc`
et les déclarations statiques des modèles Colab de `providers.weedoo9router.models`.
Les limites déclarées localement ont priorité sur celles du catalogue.

Ouvre OpenCode 2, utilise **/connect → Weedoo 9Router** et saisis ta clé 9Router.
Chaque machine enregistre sa propre connexion. Les MCP locaux, la compaction
et les limites de sortie d’outils se règlent dans ta configuration OpenCode.
L’extension `opencode-models-discovery` découvre les modèles auprès de
`/v1/models`. Après un changement sur Colab, utilise
`/models-discovery-refresh` dans OpenCode pour actualiser le catalogue.

Pour partager l’agent **DeepSeek Lecture**, place
[`deepseek-lecture.md`](opencode/deepseek-lecture.md) dans
`.opencode/agents/` du projet. Démarre DeepSeek dans **Modèles hébergés**,
puis sélectionne l’agent **DeepSeek Lecture** dans OpenCode. Il utilise
`read`, `glob` et `grep`.

Le catalogue distingue le contexte **actif**, relevé auprès du moteur,
du contexte **configuré** pour un modèle arrêté. Dans **Réglages et détails**,
**Vérifier les outils** effectue un appel de démonstration via 9Router.
La validation est mémorisée pour l’empreinte du GGUF. Le catalogue laisse
les outils désactivés tant que cette validation manque.
