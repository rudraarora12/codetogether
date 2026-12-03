import React, { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Code2, FileCode2, FolderUp, GitBranch, PanelTop, Terminal, Users } from 'lucide-react';
import Navbar from '../components/Navbar';
import UploadRoomModal from '../components/UploadRoomModal';

const previewFiles = [
  { name: 'workspace.js', lines: [
    '// One project. One shared room.',
    "import { createRoom } from './room.js';",
    '',
    "const room = createRoom('studio');",
    "room.open('src/index.js');",
    '',
    'room.onEdit(({ file, author }) => {',
    '  console.log(file, author);',
    '});'
  ] },
  { name: 'room.js', lines: [
    'export function createRoom(name) {',
    '  const files = new Map();',
    '',
    '  return {',
    '    name,',
    '    open: (path) => files.get(path),',
    '    onEdit: (handler) => events.on(name, handler),',
    '  };',
    '}'
  ] },
  { name: 'README.md', lines: [
    '# Studio',
    '',
    'Open a room to share a whole project.',
    '',
    '1. Upload your folder or ZIP.',
    '2. Send your teammate the room link.',
    '3. Open a file and start editing.'
  ] }
];

function OrbitScene() {
  const stage = useRef(null);

  function aim(event) {
    if (event.pointerType !== 'mouse') return;
    const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
    stage.current.style.setProperty('--orbit-x', ((event.clientX - left) / width - 0.5) * 26 + 'deg');
    stage.current.style.setProperty('--orbit-y', ((event.clientY - top) / height - 0.5) * -20 + 'deg');
  }

  function reset() {
    stage.current.style.removeProperty('--orbit-x');
    stage.current.style.removeProperty('--orbit-y');
  }

  return (
    <div className="orbit-scene" aria-hidden="true" onPointerMove={aim} onPointerLeave={reset}>
      <div className="orbit-grid" />
      <div className="orbit-frame">
        <i /><i /><i /><i />
      </div>
      <div ref={stage} className="orbit-stage">
        <div className="orbit-system">
          {Array.from({ length: 10 }, (_, index) => (
            <div className="orbit-ring" key={index} style={{ '--ring': index }} />
          ))}
          <div className="orbit-core"><Code2 size={37} strokeWidth={1.2} /></div>
        </div>
      </div>
      <span className="orbit-caption">SHARED WORKSPACE</span>
    </div>
  );
}

function WorkspacePreview() {
  const [file, setFile] = useState(previewFiles[0]);

  return (
    <div className="workspace-demo">
      <div className="workspace-demo-bar">
        <div><PanelTop size={15} /> <span>Workspace preview</span></div>
        <span className="demo-branch"><GitBranch size={14} /> main</span>
      </div>
      <div className="workspace-demo-grid">
        <div className="workspace-demo-files" aria-label="Preview files">
          {previewFiles.map(entry => (
            <button key={entry.name} type="button" aria-pressed={entry === file} onClick={() => setFile(entry)}>
              <FileCode2 size={15} /> {entry.name}
            </button>
          ))}
        </div>
        <div className="workspace-demo-body">
          <div className="workspace-demo-filename">{file.name}</div>
          <pre key={file.name} className="workspace-demo-code" aria-label={file.name}>
            {file.lines.map((line, index) => (
              <code key={index} className={line.startsWith('//') || line.startsWith('#') ? 'demo-comment' : ''}>
                <span aria-hidden="true">{index + 1}</span>{line || ' '}
              </code>
            ))}
          </pre>
        </div>
      </div>
    </div>
  );
}

export default function LandingPage() {
  const [uploadOpen, setUploadOpen] = useState(false);
  const openUpload = () => setUploadOpen(true);

  return (
    <div className="landing">
      <Navbar onNewRoom={openUpload} />
      <main className="landing-shell">
        <section className="landing-hero" aria-labelledby="hero-title">
          <div className="hero-copy">
            <p className="mono-label"><span /> REAL-TIME COLLABORATIVE IDE</p>
            <h1 id="hero-title">Code in<br /><em>good company.</em></h1>
            <p className="hero-description">Bring the whole project. Invite your teammates. Edit files, chat, and see changes live in the same browser workspace.</p>
            <div className="hero-actions">
              <button type="button" className="action-primary" onClick={openUpload}><FolderUp size={18} /> Upload a project</button>
              <Link className="action-secondary" to="/dashboard">Open dashboard</Link>
            </div>
          </div>
          <OrbitScene />
        </section>

        <section className="landing-preview" aria-labelledby="preview-title">
          <div className="landing-section-heading">
            <h2 id="preview-title">Inside the workspace</h2>
            <p>Click a file to explore the sample project.</p>
          </div>
          <WorkspacePreview />
          <div className="landing-capabilities">
            <article><FolderUp /><h3>Bring your own project</h3><p>Upload a folder or ZIP and keep your entire file tree together.</p></article>
            <article><Users /><h3>Share one room link</h3><p>Invite teammates, see who’s editing, and collaborate on the same files.</p></article>
            <article><Terminal /><h3>Run and preview together</h3><p>Share output in the workspace terminal and open a live web preview.</p></article>
          </div>
        </section>
      </main>
      <footer className="landing-footer">
        <Link to="/"><Code2 size={17} /> CodeTogether</Link>
        <Link to="/dashboard">Dashboard</Link>
      </footer>
      <UploadRoomModal isOpen={uploadOpen} onClose={() => setUploadOpen(false)} />
    </div>
  );
}
