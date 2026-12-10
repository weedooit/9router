# Utiliser Modèles hébergés depuis un HP sous Windows

Ouvre [Modèles hébergés sur 9Router recette](https://9router-recette.prd.weedooit.net/dashboard/hosted-models)
dans Edge ou Chrome et connecte-toi au tableau de bord. Dans le menu de gauche, la page
se trouve juste sous **Providers**. Le pilotage fonctionne depuis le navigateur, même si
le Mac mini est éteint. Sur Windows, le test OpenCode se fait dans PowerShell.

## Démarrer Qwen3.8 à 256K et vérifier la réponse

1. Dans **Catalogue Colab**, ouvre la fiche **Qwen3.8 27B Abliterated IQ4_XS**.
2. Dans le menu de contexte, sélectionne **262 144 tokens**. Clique sur **Démarrer sur le L4**
   si le modèle est arrêté, ou **Appliquer le contexte** si un autre contexte est actif.
   Si la fiche affiche déjà **Prêt · L4** et **Contexte actif · 262 144 tokens**, passe directement au test.
3. Si la page affiche **Autoriser Drive dans Google**, ouvre le lien, autorise ton compte
   Google, puis reviens dans 9Router et clique sur **Reprendre après l’autorisation**.
   Attends la fin du chargement et le résultat **Le modèle répond via 9Router**.
4. Clique sur **Tester en streaming**, saisis un message et clique sur **Envoyer**.

Le réglage dans la liste est le contexte demandé. **Contexte actif** donne la valeur que
le moteur Colab a effectivement chargée. Un seul modèle tourne sur ce L4 à la fois.
Démarrer un autre profil remplace le modèle chargé et sa route devient celle à utiliser.

## Utiliser Qwen3.8 dans OpenCode

| Champ | Valeur pour la recette |
| --- | --- |
| URL de base | `https://9router-recette.prd.weedooit.net/v1` |
| Route 9Router | `colab-gpu/qwen3.8-27b-abliterated-iq4-xs` |
| Identifiant OpenCode | `weedoo9router/colab-gpu/qwen3.8-27b-abliterated-iq4-xs` |
| Contexte du profil 256K | `262144` |
| Limite de sortie du bloc OpenCode | `4096` |

1. Si la route manque dans OpenCode 2, clique sur **Configuration OpenCode**
   dans l’en-tête de la page et fusionne le bloc du plugin et du fournisseur
   avec ton `opencode.jsonc`. Dans OpenCode, actualise le catalogue avec
   `/models-discovery-refresh`.
2. Dans OpenCode, utilise `/connect` pour enregistrer ta clé 9Router auprès
   du fournisseur **Weedoo 9Router**. La clé doit autoriser la route choisie.
3. Dans PowerShell, lance cette commande avec ton fournisseur `weedoo9router` configuré.

   ```powershell
   $modele = 'weedoo9router/colab-gpu/qwen3.8-27b-abliterated-iq4-xs'
   opencode run --model $modele 'Quel est le satellite naturel de la Terre ? Réponds seulement avec son nom.'
   ```

Si tu dois charger la clé uniquement dans le PowerShell courant, saisis-la avec une
invite masquée avant de lancer la commande OpenCode.

```powershell
$cle = Read-Host 'Clé API 9Router' -AsSecureString
$env:WEEDOO_9ROUTER_API_KEY = [System.Net.NetworkCredential]::new('', $cle).Password
Remove-Variable cle
```

## Ajouter un modèle ou arrêter une session

- Pour EXL3, sélectionne **Ajouter un modèle → EXL3**, puis saisis un dépôt
  public Hugging Face. Affiche et vérifie la variante avant de choisir
  le contexte. Le premier démarrage sauvegarde les poids sur Drive avant
  de charger le modèle sur le L4.

- Clique sur **Ajouter un modèle** et colle le lien d’un fichier GGUF public sur
  Hugging Face ou saisis le dépôt et le nom du fichier. Donne-lui un nom, un
  identifiant de route unique et un contexte, puis clique sur **Ajouter au catalogue**.
  La fiche est créée avant le téléchargement et tu peux démarrer le modèle séparément.
- Pour vérifier le parcours avec un modèle léger, le profil de recette
  **Qwen2.5 0.5B Instruct Q4_K_M** existe déjà à **8 192 tokens**. Sa route
  est `colab-gpu/qwen2.5-0.5b-instruct-q4-k-m`.
- Clique sur **Actualiser les mesures** pour afficher le solde et le débit horaire
  du compte Colab, ainsi que les ressources de la VM. Le débit du compte peut
  inclure d’autres sessions actives.
- **Arrêter le L4** libère la session gérée. **Arrêter toutes les sessions** montre
  les sessions du compte avant confirmation. Vérifie la liste avant de confirmer.
  Les GGUF mis en cache sur Google Drive restent disponibles pour le prochain démarrage.

Pour simplement retrouver OpenCode plus tard avec Qwen3.8 actif, laisse la session L4
allouée. Fermer le navigateur ou PowerShell laisse tourner cette session, qui continue
de consommer des unités tant que Colab la garde allouée.

Pour installer ou dépanner le contrôleur côté VPS, consulte le
[guide de déploiement](../deploy/hosted-models/README.md).
