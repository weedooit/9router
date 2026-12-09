# Modèles hébergés en recette

La page est accessible dans **Modèles hébergés** après connexion au
tableau de bord 9Router. Une clé API d’inférence ne permet pas de piloter Colab.
Pour démarrer un modèle depuis Windows et le tester dans OpenCode, consulte le
[guide HP](../../docs/modeles-heberges-hp.md).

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
