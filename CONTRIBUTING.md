# Contribuer à Wiloo AI

Merci pour votre intérêt pour **Wiloo AI** ! Ce projet est volontairement minimaliste : un backend Rust/Tauri v2 et un frontend HTML/CSS/JS sans bundler.

## Mise en place rapide

1. Forkez puis clonez le dépôt :
   ```bash
   git clone https://github.com/wilodevweb/wiloo-ai.git
   cd wiloo-ai
   ```
2. Installez les prérequis indiqués dans le [README.md](README.md) (Rust, Tauri CLI v2, Ollama et dépendances système).
3. Lancez l'application en développement :
   ```bash
   cargo tauri dev
   ```

## Conventions

- **Frontend (`src/`)** : gardez du HTML/CSS/JS vanilla compatible hors ligne (évitez d'ajouter des dépendances externes chargées depuis un CDN, la CSP est volontairement stricte).
- **Backend (`src-tauri/src/`)** :
  - Respectez les erreurs explicites en français côté utilisateur.
  - Utilisez `Storage::atomic_write` pour toute nouvelle écriture disque.
  - Ne cassez pas la rétrocompatibilité des fichiers `settings.json` / `conversations.json` (`#[serde(default)]`).
- **Git** :
  - Créez une branche dédiée par changement (`feat/...`, `fix/...`, `docs/...`).
  - Ne commitez jamais `src-tauri/target/`, de secrets ou de données personnelles.

## Avant d'ouvrir une Pull Request

- Vérifiez que `cargo check --manifest-path src-tauri/Cargo.toml` passe sans erreur.
- Testez manuellement le flux concerné (streaming, arrêt, historique, paramètres, gestion RAM).
- Décrivez clairement le problème résolu ou la fonctionnalité ajoutée (captures d'écran bienvenues pour tout changement visuel).
