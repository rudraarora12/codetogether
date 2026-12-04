import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { 
  LogIn, 
  Search, 
  Users, 
  Trash2, 
  UploadCloud,
  FolderGit2,
  FolderOpen,
  RefreshCw
} from 'lucide-react';
import Navbar from '../components/Navbar';
import Modal from '../components/Modal';
import UploadRoomModal from '../components/UploadRoomModal';
import { useAuth } from '../context/AuthContext';
import { fetchRoomSummaries, parseRoomDestination } from '../services/roomDirectory';
import { hostedBeta } from '../services/config';

export default function DashboardPage() {
  const { recentRooms, removeRecentRoom } = useAuth();
  const navigate = useNavigate();

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedLangFilter, setSelectedLangFilter] = useState('all');
  const [directory, setDirectory] = useState(null);
  const [refresh, setRefresh] = useState(0);

  // "Start Collaborating" Project Upload Modal state
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);

  // Join Room Modal state
  const [isJoinOpen, setIsJoinOpen] = useState(false);
  const [joinRoomInput, setJoinRoomInput] = useState('');
  const [joinError, setJoinError] = useState('');
  const [isJoining, setIsJoining] = useState(false);
  const joinRequest = useRef(null);

  useEffect(() => {
    if (recentRooms.length === 0) return;
    const controller = new AbortController();
    const roomIds = recentRooms.map(room => room.id);
    let pending = false;
    async function loadDirectory() {
      if (pending) return;
      pending = true;
      try {
        const rooms = await fetchRoomSummaries(roomIds, controller.signal);
        if (!controller.signal.aborted) setDirectory({ history: recentRooms, rooms, error: false });
      } catch {
        if (!controller.signal.aborted) setDirectory({ history: recentRooms, rooms: [], error: true });
      } finally {
        pending = false;
      }
    }

    loadDirectory();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') loadDirectory();
    }, 15000);

    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [recentRooms, refresh]);

  useEffect(() => () => joinRequest.current?.abort(), []);

  const closeJoin = () => {
    joinRequest.current?.abort();
    setIsJoining(false);
    setJoinError('');
    setIsJoinOpen(false);
  };

  const handleJoinRoom = async (e) => {
    e.preventDefault();
    if (isJoining) return;
    const destination = parseRoomDestination(joinRoomInput, window.location.origin);
    if (!destination) {
      setJoinError('Enter a room ID or a complete CodeTogether invite link.');
      return;
    }
    if (destination.externalUrl) {
      window.location.assign(destination.externalUrl);
      return;
    }
    if (hostedBeta && destination.isInvite) {
      closeJoin();
      navigate(destination.path);
      return;
    }

    const controller = new AbortController();
    joinRequest.current = controller;
    setIsJoining(true);
    setJoinError('');
    try {
      const [room] = await fetchRoomSummaries([destination.roomId], controller.signal);
      if (controller.signal.aborted) return;
      if (!room) {
        setJoinError('Room not found on this server. Check the ID or paste the full invite link.');
        return;
      }
      closeJoin();
      navigate(destination.path);
    } catch (error) {
      if (error.name !== 'AbortError') setJoinError('Could not reach the room server. Try again when it is running.');
    } finally {
      if (!controller.signal.aborted) setIsJoining(false);
    }
  };

  const currentDirectory = directory?.history === recentRooms ? directory : null;
  const isLoading = recentRooms.length > 0 && !currentDirectory;
  const savedOnly = isLoading || currentDirectory?.error;
  const rooms = currentDirectory && !currentDirectory.error ? currentDirectory.rooms : recentRooms;
  const stacks = new Map(rooms.map(room => [
    room.projectType || room.language,
    room.projectTypeName || room.primaryLanguage || room.language
  ]));
  const query = searchQuery.trim().toLowerCase();
  const filteredRooms = rooms.filter(room => {
    const matchesSearch =
      room.name.toLowerCase().includes(query) || room.id.toLowerCase().includes(query);
    const matchesLang = selectedLangFilter === 'all' ||
      !stacks.has(selectedLangFilter) || (room.projectType || room.language) === selectedLangFilter;
    return matchesSearch && matchesLang;
  });

  return (
    <div className="min-h-screen bg-[#000000] text-gray-200 flex flex-col selection:bg-indigo-600/30 selection:text-cyan-200">
      <Navbar onNewRoom={() => setIsUploadModalOpen(true)} />

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
        <header className="dashboard-heading">
          <div>
            <h1>Project rooms</h1>
            <p>Open a recent room, upload a project, or join your teammates.</p>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <button type="button" className="action-secondary" onClick={() => setIsJoinOpen(true)}>
              <LogIn size={16} /> Join a room
            </button>
            <button type="button" className="action-primary" onClick={() => setIsUploadModalOpen(true)}>
              <UploadCloud size={16} /> Upload a project
            </button>
          </div>
        </header>

        {/* Recent Rooms Header & Filter Bar */}
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-bold text-white">Recent rooms</h2>
              <p className="text-sm text-gray-400">Saved for this profile in this browser.</p>
            </div>

            {/* Search & Filter */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search project rooms..."
                  aria-label="Search project rooms"
                  className="pl-8 pr-3 py-1.5 bg-[#0d0d0d] border border-gray-800 rounded-lg text-xs text-white placeholder-gray-500 focus:outline-none focus:border-indigo-500 w-44 sm:w-56"
                />
              </div>

              <select
                value={stacks.has(selectedLangFilter) ? selectedLangFilter : 'all'}
                onChange={(e) => setSelectedLangFilter(e.target.value)}
                aria-label="Filter by project stack"
                className="bg-[#0d0d0d] border border-gray-800 rounded-lg px-2.5 py-1.5 text-xs text-gray-300 focus:outline-none focus:border-indigo-500"
              >
                <option value="all">All Stacks</option>
                {[...stacks].map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
              <button type="button" onClick={() => setRefresh(value => value + 1)}
                aria-label="Refresh room status" className="rounded-lg border border-gray-800 p-2 hover:bg-gray-800">
                <RefreshCw size={15} />
              </button>
            </div>
          </div>

          {/* Rooms Grid */}
          {currentDirectory?.error && (
            <p role="status" className="rounded-lg border border-gray-700 px-3 py-2 text-sm text-gray-300">
              The room server is unavailable. Showing this browser’s saved history.
            </p>
          )}
          {isLoading && (
            <p role="status" className="text-sm text-gray-400">Showing saved rooms while live status loads…</p>
          )}
          {filteredRooms.length === 0 ? (
            <div className="p-12 text-center border border-dashed border-gray-800 rounded-2xl bg-[#0d0d0d]/40 space-y-3">
              <FolderOpen className="w-10 h-10 text-cyan-400 mx-auto" />
              <p className="text-sm text-gray-300 font-medium">
                {rooms.length > 0 ? 'No rooms match your filters.' : 'No recent project rooms.'}
              </p>
              <p className="text-xs text-gray-500 max-w-sm mx-auto">
                Upload your complete project folder or ZIP (React, Node, Python, C++, Java, etc.) to start collaborating.
              </p>
              <button
                onClick={() => setIsUploadModalOpen(true)}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs transition-colors inline-flex items-center space-x-1.5"
              >
                <UploadCloud className="w-4 h-4" />
                <span>Upload Project Folder</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredRooms.map((room) => (
                <div
                  key={room.id}
                  className="workspace-card group relative p-5 rounded-2xl bg-[#0d0d0d] border border-gray-800/80 hover:border-indigo-500/50 hover:bg-[#111111] transition-all shadow-lg space-y-4 flex flex-col justify-between"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between">
                      <div className="w-9 h-9 rounded-xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-cyan-400">
                        <FolderGit2 className="w-5 h-5" />
                      </div>

                      <button
                        onClick={() => removeRecentRoom(room.id)}
                        className="relative z-10 p-1 rounded-lg hover:bg-rose-500/20 text-gray-400 hover:text-rose-400 transition-all"
                        title="Remove from history"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div>
                      <h3 className="text-base font-semibold text-white truncate">
                        <Link className="workspace-card-link" to={"/room/" + room.id}>{room.name}</Link>
                      </h3>
                      <p className="text-[11px] font-mono text-gray-500 truncate mt-0.5">
                        Room ID: {room.id}
                      </p>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-gray-800/60 flex items-center justify-between text-xs">
                    <div className="flex items-center space-x-2 text-[11px] text-gray-400">
                      <Users className="w-3.5 h-3.5 text-indigo-400" />
                      <span>{savedOnly ? (isLoading ? 'Checking status…' : 'Status unavailable') : `${room.collaboratorsCount} online`}</span>
                    </div>

                    <span className="font-medium text-gray-300">Open workspace</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </main>

      {/* Upload Project Folder Modal */}
      <UploadRoomModal
        isOpen={isUploadModalOpen}
        onClose={() => setIsUploadModalOpen(false)}
      />

      {/* Join Room Modal */}
      <Modal
        isOpen={isJoinOpen}
        onClose={closeJoin}
        title="Join Collaborative Workspace"
        maxWidth="max-w-md"
      >
        <form onSubmit={handleJoinRoom} className="space-y-4 text-xs">
          <p className="text-gray-400 leading-relaxed">
            Enter the Room ID or paste the full invitation link sent by your teammate.
          </p>

          <div className="space-y-1.5">
            <label htmlFor="join-room-link" className="font-semibold text-gray-300">Room ID or link</label>
            <input
              id="join-room-link"
              type="text"
              required
              autoFocus
              value={joinRoomInput}
              onChange={(e) => { setJoinRoomInput(e.target.value); setJoinError(''); }}
              disabled={isJoining}
              placeholder="e.g. proj-abc123 or http://localhost:5173/room/proj-abc123"
              className="w-full bg-[#131313] border border-gray-800 rounded-xl px-3 py-2 text-xs text-white placeholder-gray-500 outline-none focus:border-cyan-500 font-mono"
            />
          </div>

          {joinError && <p role="alert" className="text-sm text-gray-200">{joinError}</p>}

          <div className="flex items-center justify-end space-x-2 pt-2">
            <button
              type="button"
              onClick={closeJoin}
              className="px-3.5 py-2 rounded-xl text-gray-400 hover:text-white hover:bg-gray-800 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isJoining}
              className="action-primary"
            >
              {isJoining ? 'Checking room…' : 'Join Project Room'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
