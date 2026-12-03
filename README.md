# CodeTogether — Full Project Collaboration IDE 🚀

A modern, browser-based collaborative development environment designed like **VS Code + Google Docs + Replit**, specifically engineered for hackathons and team development.

**Core Workflow: Upload Project Folder / ZIP → Create One Room → Invite Teammates via One Link → Collaborate on Entire Project Tree Concurrently → Run Project Together in an Isolated Sandbox.**

---

## ⚡ Key Capabilities

### 1. Upload an Entire Project Folder / ZIP Archive
- **Folder Picker & ZIP Upload:** Upload complete project folders directly from your computer preserving full relative directory hierarchies, or drop a `.zip` archive.
- **Smart Language & Framework Detection:** Automatically detects project types (React + Vite, Node.js + Express, Python, Java, C++, static HTML/CSS/JS) without requiring manual configuration.
- **Configurable Ignore Filtering:** Skips `node_modules`, `.git`, `dist`, `build`, `.next`, `__pycache__`, `.venv`, and `vendor` by default.
- **Secret & Traversal Protection:** Excludes `.env` files by default to prevent leaking credentials, sanitizes archive entries against path traversal / zip slip attacks, and validates file counts and size limits.
- **Interactive Pre-Upload Review:** Inspect the complete project tree structure, total file count, total size, and detected start command before launching the room.

### 2. One Room for the Entire Project
- Exactly **one room** represents the complete multi-file project workspace.
- Every file in the project belongs to the same collaborative room URL (`http://localhost:5173/room/<roomId>`).
- Creator is assigned room ownership with administrative rights.

### 3. VS Code-Style Project File Explorer
- Hierarchical tree view on the left sidebar with expand / collapse controls.
- File icons for all popular programming languages and configurations.
- Real-time file & folder operations: create files, create folders, rename entries, and delete with confirmation.
- **Live Peer Presence in Tree:** Displays which file each teammate is actively viewing or editing directly on the file tree and editor tab bar.
- Search across project files and symbols.
- 1-click **Download Complete Project as ZIP**.

### 4. Real-Time Multi-File Collaboration
- **Monaco Editor + Yjs CRDT + y-monaco + Socket.IO:**
  - Multiple users can edit the **same file simultaneously** without conflicts or overwrites.
  - Different users can edit **different files concurrently** across the project tree.
  - Live colored cursors with floating collaborator name badges.
  - Separate collaborative CRDT document state maintained per file using stable identifiers.
  - Automatic debounced persistence of modified files to backend storage.
  - Complete document recovery upon network reconnection.

### 5. Local project server and web preview
- **Local execution:** Open the room at `http://localhost:5173` and click **Run Project**. Static projects are served directly. Project commands run on the host in a fresh working copy, so run projects you trust.
- **Configure:** In **Workspace Settings → Local server**, set a command, working folder, or port. For custom servers, listen on `127.0.0.1` and the supplied `PORT`. Use `{{port}}` in a command to pass the assigned port as an argument. Restart subprocesses to pick up changed project files.
- **Vite + FastAPI:** Auto-detection recognizes projects with `frontend/package.json`, `backend/requirements.txt`, and `backend/app/main.py`. The first run installs dependencies and starts both services. Requests to the Vite preview’s `/api` go to the matching FastAPI process. If the upload has no backend `.env`, the runner creates a fresh SQLite database in the working copy and applies included migrations and sample seed data.
- **Shared Runtime:** One shared project runtime per room. When one collaborator runs the project, build logs and runtime stdout/stderr stream live to all teammates' terminals.
- **Application Web Preview Panel:** When a project launches a web server (e.g. Vite dev server or Express), an embedded preview panel opens with responsive viewport toggles (Desktop, Tablet, Mobile), address bar, reload button, and open in new tab.

### 6. Integrated Collaboration Suite
- **Team Chat:** Real-time messages with timestamps, sender avatars, unread message count badges, and quick emoji reactions.
- **Collaborator Presence Panel:** Shows online status, active file indicators (e.g. "Editing: `src/App.jsx`"), room owner badge, and quick invite link.
- **Shared Terminal:** Multi-tab console with project build logs, runtime streaming output, and interactive sandbox CLI.

---

## 🛠 Tech Stack

- **Frontend:** React 18, Vite 6, Monaco Editor (`@monaco-editor/react`), Yjs (`yjs`, `y-webrtc`, custom `MonacoBinding`), Socket.IO Client, Tailwind CSS v3, Lucide React, JSZip.
- **Backend:** Node.js, Express, Socket.IO, Yjs, Tree-Kill, JSZip, and a local project runner.

---

## 🚀 Running the Platform

### 1. Start the Fullstack Platform (Backend + Frontend)
```bash
npm run fullstack
```
This concurrently starts:
- The Express + Socket.IO Collaboration Server on **`http://localhost:5001`**
- The Vite Frontend Development Server on **`http://localhost:5173`**

### Dashboard and data storage

Upload a project or open a valid room to add it to **Recent rooms**. The dashboard gets project names, stacks, and the current online counts from the server. Removing an item clears it from this profile’s recent history on this browser. The room and its files stay on the server.

- **Local development:** No database credentials are required. Room metadata and project files are saved under `server/storage/`. Recent room history is stored in the browser, separately for each local profile.
- **Hosted server:** Keep `server/storage/` on a persistent volume so rooms and project edits survive redeploys. The bundled Docker Compose file already mounts it as a named volume. The backend also accepts an optional `MONGODB_URI` for the existing MongoDB integration.
- **Cross-device dashboard:** Recent room history is browser-local. Server-synced private dashboards would need verified accounts, server-side room access controls, and saved per-account history.

### File history

Open a file and press **Ctrl+Shift+H**, or select **History** next to **Invite Teammates**. Filter by teammate and choose a timestamp to see a read-only comparison. CodeTogether groups a teammate’s consecutive edits into short revisions and keeps up to 30 recent revisions per file within a 4 MB text budget. Recording starts with edits made after this feature is running. History is stored alongside project data under `server/storage/history/`.

### 2. Run the Automated Integration Test Suite
```bash
npm test
```
Executes the automated end-to-end verification suite testing health checks, multi-file project upload, language detection, file CRUD, ZIP export, isolated sandbox execution, and multi-client real-time Socket.IO + Yjs synchronization.

---

## 🧪 Testing with Teammates (Two Browser Sessions)

1. Open **[http://localhost:5173](http://localhost:5173)** in Browser Window 1.
2. Click **"Upload Project Folder / ZIP"** and select a project folder or `.zip` file.
3. Review the project structure and click **"Create Collaborative Room"**.
4. In Browser Window 1, click **"Invite Teammates"** in the top toolbar and copy the link.
5. Open **Test joining on this computer** in the invite dialog, or open the invitation link on a teammate's device on the same Wi-Fi or hotspot. Enter a display name and select **Join room**.
6. Open different files in each window — observe collaborator presence indicators showing what file each teammate is in.
7. Open the same file in both windows — type simultaneously and observe real-time conflict-free CRDT synchronization with colored cursor badges and name tags.
8. Click **"Run Project"** — watch build logs stream live in both windows, and inspect the running application in the **Web Preview** panel.

If the host has multiple network adapters, select the Wi-Fi or Ethernet adapter your teammate can reach before copying the link. Windows Firewall must allow the Vite dev server on that network. For teammates on a different network, use the invite dialog on a shared, hosted CodeTogether instance.
