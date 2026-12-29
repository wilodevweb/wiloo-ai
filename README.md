# Wiloo AI (`ollama-chat`)

<p align="center">
  <img src="docs/wiloo-avatar.png" alt="Wiloo — Avatar 3D interactif" width="220" />
</p>

Une application de bureau **ultra-légère, rapide et 100 % locale** pour discuter avec vos modèles IA **[Ollama](https://ollama.com)**, construite avec **Tauri v2**, **Rust**, **HTML/CSS/JavaScript vanilla** et un avatar 3D interactif (**Three.js**).

Aucune donnée ne quitte votre machine : vos conversations, vos paramètres et les modèles restent entièrement en local.

---

## Aperçu

| Écran d'accueil (avatar 3D Wiloo) | Vue conversation (Markdown & coloration syntaxique) |
| :---: | :---: |
| <img src="docs/screenshot-home.png" alt="Écran d'accueil de Wiloo AI" width="320" /> | <img src="docs/screenshot-chat.png" alt="Conversation dans Wiloo AI" width="320" /> |

<p align="center">
  <img src="docs/wiloo-gestures.png" alt="Gestes et expressions de Wiloo : joyeux, curieux, surpris, amour" width="760" />
</p>

---

## À quoi ça sert ?

Ollama permet de faire tourner des modèles de langage (LLM) sur son propre ordinateur, mais il fonctionne principalement en ligne de commande. **Wiloo AI** lui ajoute une interface de bureau compacte et agréable :

- **Compacte et discrète** : s'ouvre comme une fenêtre latérale ancrée à droite de l'écran.
- **Économe en mémoire** : basée sur **Tauri v2 + Rust** (pas d'Electron, pas de Node.js au runtime, pas de bundler frontend).
- **Respectueuse de la vie privée** : zéro télémétrie, zéro compte, zéro cloud.
- **Prête au quotidien** : rendu Markdown, coloration syntaxique du code avec bouton *Copier*, historique avec recherche et renommage automatique des conversations.

---

## Fonctionnalités

- **Streaming temps réel** des réponses via `/api/chat`, bouton **Stop** et métriques de vitesse (tokens/s, nombre de tokens, durée).
- **Avatar 3D interactif "Wiloo"** (`Three.js`) avec 7 humeurs (`neutral`, `happy`, `curious`, `wink`, `surprised`, `love`, `sleepy`), **mains flottantes articulées** (salut, pose de réflexion, surprise, câlin près du cœur), **antenne à physique ressort**, micro-gestes spontanés au repos, cycle d'expressions au clic, clignements organiques (dont double clignement) et prise en charge de `prefers-reduced-motion`.
- **Démarrage automatique d'Ollama** (`ollama serve` sans fenêtre console sur Windows) lorsqu'une URL locale est configurée (`localhost`, `127.0.0.1`, `::1`, `0.0.0.0`).
- **Gestion intelligente de la RAM** :
  - Préchargement du modèle sélectionné.
  - Affichage de la mémoire occupée (`/api/ps`).
  - Mise en veille automatique après inactivité (1 à 10 min ou désactivable).
  - Déchargement automatique à la fermeture de l'application.
  - Bouton manuel **Libérer**.
- **Rendu Markdown complet & coloration syntaxique** intégrés (liens sécurisés, code inline, blocs de code avec bouton *Copier*).
- **Historique persistant local** (`conversations.json` + `settings.json` en écriture atomique) : recherche, création, renommage manuel, suppression et **génération automatique de titre en français** après le premier échange (en nettoyant les éventuels blocs `<think>...</think>`).
- **Support d'un serveur Ollama local ou distant** avec bouton *Tester*.

---

## Architecture

```mermaid
flowchart LR
    UI["Frontend (src/)\nHTML / CSS / JS vanilla\n+ Three.js (Wiloo 3D)"]
    IPC["Tauri v2 IPC\n(commandes & événements)"]
    RS["Backend Rust (src-tauri/)\nreqwest + tokio + storage JSON"]
    OL["Serveur Ollama\nhttp://127.0.0.1:11434"]

    UI <--> IPC <--> RS <--> OL
```

- **Frontend (`src/`)** : aucun bundler ni étape de build Node requise (`frontendDist: "../src"`).
- **Backend (`src-tauri/src/`)** :
  - `lib.rs` : commandes Tauri, démarrage automatique d'Ollama, surveillance d'inactivité et arrêt propre.
  - `ollama.rs` : client HTTP asynchrone (`/api/version`, `/api/tags`, `/api/ps`, `/api/generate`, `/api/chat` en streaming).
  - `storage.rs` : persistance atomique de `settings.json` et `conversations.json`.
  - `main.rs` : point d'entrée.

---

## Prérequis

### 1. Pour utiliser l'application
- **[Ollama](https://ollama.com/download)** installé et accessible dans le `PATH` (si vous utilisez l'auto-démarrage local).
- Au moins un modèle téléchargé, par exemple :
  ```bash
  ollama pull qwen2.5:3b
  ```
  *(ou tout autre modèle compatible avec votre RAM/VRAM, ex. `llama3.2:3b`, `gemma3:4b`, `mistral`, etc.)*

### 2. Pour compiler depuis les sources
- **[Rust](https://rustup.rs/)** (toolchain `stable`).
- **Tauri CLI v2** :
  ```bash
  cargo install tauri-cli --version "^2"
  ```
- **Dépendances système selon votre OS :**
  - **Windows** : [Visual Studio Build Tools 2022](https://visualstudio.microsoft.com/visual-cpp-build-tools/) (charge de travail *Développement Desktop en C++*) + [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/) (déjà préinstallé sur Windows 10/11 récents).
  - **Linux (Debian/Ubuntu)** :
    ```bash
    sudo apt update
    sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
    ```
  - **macOS** : Xcode Command Line Tools (`xcode-select --install`).

> **Note :** Aucune installation `npm` / `node_modules` n'est nécessaire pour ce projet.

---

## Installation et compilation

```bash
# 1. Cloner le dépôt
git clone https://github.com/wilodevweb/wiloo-ai.git
cd wiloo-ai

# 2. Vérifier que Ollama fonctionne (optionnel si l'auto-démarrage est actif)
ollama list

# 3. Lancer en mode développement
cargo tauri dev

# 4. Compiler la version finale (installateurs + exécutable optimisé)
cargo tauri build
```

Les exécutables et installateurs compilés sont générés dans :
- `src-tauri/target/release/` (exécutable)
- `src-tauri/target/release/bundle/` (installateurs `.msi` / `.exe` sur Windows, `.AppImage` / `.deb` sur Linux, `.dmg` sur macOS)

> Le profil `release` est optimisé pour la taille (`opt-level = "s"`, `lto = true`, `strip = true`, `panic = "abort"`).

---

## Utilisation

### Raccourcis clavier

| Raccourci | Action |
|---|---|
| `Entrée` | Envoyer le message |
| `Maj + Entrée` | Ajouter un saut de ligne |
| `Ctrl + N` | Nouvelle conversation |
| `Ctrl + K` | Ouvrir l'historique et la recherche |
| `Ctrl + ,` | Ouvrir les paramètres |
| `Échap` | Fermer le tiroir d'historique ou la modale de paramètres |

### Paramètres principaux

| Paramètre | Défaut | Description |
|---|---|---|
| Adresse du serveur Ollama | `http://127.0.0.1:11434` | URL locale ou distante d'un serveur Ollama |
| Prompt système | Persona *Wiloo* en français | Instructions permanentes envoyées au modèle |
| Température | `0.70` | Créativité des réponses (`0.0` à `2.0`) |
| Top-P | `0.90` | Échantillonnage nucléus (`0.0` à `1.0`) |
| Contexte (`num_ctx`) | `4096` | Taille de la fenêtre de contexte (jusqu'à `131072` côté backend) |
| Mise en veille RAM | `3 min` | Décharge les modèles après inactivité (`0` = jamais) |
| Démarrage auto d'Ollama | Activé | Lance `ollama serve` automatiquement si l'URL est locale |
| Libérer la RAM à la fermeture | Activé | Décharge les modèles chargés quand vous fermez la fenêtre |

### Emplacement des données locales

Les fichiers `settings.json` et `conversations.json` sont stockés dans le dossier `app_data_dir` de l'identifiant `com.nmd.ollama-chat` :
- **Windows** : `%APPDATA%\com.nmd.ollama-chat\`
- **Linux** : `~/.local/share/com.nmd.ollama-chat/`
- **macOS** : `~/Library/Application Support/com.nmd.ollama-chat/`

---

## Structure du projet

```text
wiloo-ai/
├── .gitignore
├── CONTRIBUTING.md
├── LICENSE
├── README.md
├── docs/                       # Captures d'écran et aperçu de l'avatar 3D
│   ├── wiloo-avatar.png
│   ├── wiloo-gestures.png
│   ├── screenshot-home.png
│   └── screenshot-chat.png
├── src/                        # Frontend (HTML / CSS / JS vanilla)
│   ├── index.html              # Structure de l'interface
│   ├── styles.css              # Thème clair & mise en page
│   ├── app.js                  # Logique chat, streaming, Markdown, raccourcis
│   ├── wiloo-3d.js             # Contrôleur et scène 3D de l'avatar Wiloo
│   └── vendor/
│       └── three.min.js        # Three.js embarqué localement (hors ligne)
└── src-tauri/                  # Backend Rust & configuration Tauri v2
    ├── Cargo.toml
    ├── Cargo.lock
    ├── build.rs
    ├── tauri.conf.json
    ├── capabilities/
    ├── gen/schemas/
    ├── icons/
    └── src/
        ├── main.rs
        ├── lib.rs              # Commandes Tauri, cycle de vie & fenêtre
        ├── ollama.rs           # Client HTTP & streaming Ollama
        └── storage.rs          # Sauvegarde atomique JSON
```

---

## Dépannage

- **« Ollama est inaccessible »**
  - Vérifiez qu'Ollama est bien installé (`ollama --version`).
  - Lancez manuellement `ollama serve` dans un terminal puis cliquez sur **Réessayer**.
  - Vérifiez l'URL dans les **Paramètres** (`Ctrl + ,`) avec le bouton **Tester**.
- **Aucun modèle dans la liste**
  - Téléchargez un modèle avec `ollama pull qwen2.5:3b` (ou un autre modèle), puis cliquez sur le bouton d'actualisation dans le menu des modèles.
- **L'avatar 3D ne s'affiche pas**
  - L'avatar nécessite WebGL. S'il n'est pas disponible (ou si la machine n'a pas de pilote graphique compatible), le reste de l'application fonctionne normalement.
- **La génération est lente ou utilise trop de RAM**
  - Choisissez un modèle plus petit (ex. `1.5b` / `3b`), réduisez `num_ctx` à `2048` dans les paramètres, ou réglez la mise en veille RAM sur `1 min`.
- **Erreur à la compilation Rust sur Windows**
  - Assurez-vous que *Visual Studio Build Tools 2022* dispose bien de la charge de travail **Développement Desktop en C++** et du **Windows SDK**.

---

## Contribuer

Les contributions, idées et rapports de bug sont les bienvenus ! Consultez [CONTRIBUTING.md](CONTRIBUTING.md) pour les détails techniques.

## Licence

Distribué sous licence **MIT** — voir le fichier [LICENSE](LICENSE).
