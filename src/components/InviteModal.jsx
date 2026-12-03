import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, Users } from 'lucide-react';
import Modal from './Modal';
import { getBackendUrl, hostedBeta } from '../services/config';
import { apiFetch } from '../services/apiFetch';

function isLoopback(hostname) {
  return ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
}

export default function InviteModal({ isOpen, onClose, roomId, roomName, collaborators, isOwner }) {
  const { hostname, origin, port, protocol } = window.location;
  const local = !hostedBeta && isLoopback(hostname);
  const [network, setNetwork] = useState({ addresses: [], status: 'loading' });
  const [selectedAddress, setSelectedAddress] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const [hostedInvite, setHostedInvite] = useState(null);
  const [creating, setCreating] = useState(false);
  const [inviteError, setInviteError] = useState('');
  const linkInput = useRef(null);

  useEffect(() => {
    if (!isOpen || !local) return;

    const controller = new AbortController();
    setNetwork({ addresses: [], status: 'loading' });
    fetch(`${getBackendUrl()}/api/network-info`, { signal: controller.signal })
      .then(response => {
        if (!response.ok) throw new Error('Network discovery failed');
        return response.json();
      })
      .then(data => {
        const addresses = (data.allIps ?? []).filter(entry => !entry.address.startsWith('169.254.'));
        setNetwork({ addresses, status: 'ready' });
      })
      .catch(error => {
        if (error.name !== 'AbortError') setNetwork({ addresses: [], status: 'error' });
      });

    return () => controller.abort();
  }, [isOpen, local]);

  const address = network.addresses.find(entry => entry.address === selectedAddress)?.address
    ?? network.addresses[0]?.address;
  const inviteOrigin = local
    ? address && `${protocol}//${address}${port ? `:${port}` : ''}`
    : origin;
  const inviteUrl = hostedBeta
    ? hostedInvite && hostedInvite.expiresAt > Date.now()
      ? `${origin}/room/${encodeURIComponent(roomId)}?invite=${hostedInvite.token}` : ''
    : inviteOrigin
    ? `${inviteOrigin}/room/${encodeURIComponent(roomId)}?invite=1`
    : '';
  const copyMessage = copyStatus === inviteUrl ? 'Copied!' : copyStatus === 'manual'
    ? 'Link selected. Press Ctrl+C or use Copy in your browser.'
    : '';

  async function createHostedInvite() {
    setCreating(true);
    setInviteError('');
    try {
      const response = await apiFetch(`${getBackendUrl()}/api/rooms/${encodeURIComponent(roomId)}/invites`, { method: 'POST' });
      if (!response.ok) throw new Error('Could not create an invite. Check that you own this room.');
      setHostedInvite(await response.json());
    } catch (error) {
      setInviteError(error.message);
    } finally {
      setCreating(false);
    }
  }

  async function copyLink() {
    try {
      if (!navigator.clipboard) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(inviteUrl);
      setCopyStatus(inviteUrl);
    } catch {
      const input = linkInput.current;
      if (!input) return;
      input.focus();
      input.select();
      let copied = false;
      try {
        copied = document.execCommand?.('copy');
      } catch {
        // The selected link can still be copied manually.
      }
      setCopyStatus(copied ? inviteUrl : 'manual');
    }
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Invite Teammates" maxWidth="max-w-lg">
      <div className="space-y-4 text-sm">
        <p className="text-gray-300">
          Share the link to <strong className="text-white">{roomName}</strong>. {hostedBeta
            ? 'Teammates sign in with an approved beta email. Links expire after seven days.'
            : 'Teammates open it, enter their name, and join this room.'}
        </p>

        {local && (
          <p className="text-gray-400">
            Connect both devices to the same Wi-Fi or hotspot. For teammates on other networks, open the hosted app and copy the link from there.
          </p>
        )}

        {local && network.addresses.length > 1 && (
          <label className="block space-y-1 text-gray-300">
            <span>Network adapter</span>
            <select
              value={address}
              onChange={event => {
                setSelectedAddress(event.target.value);
                setCopyStatus('');
              }}
              className="w-full rounded-lg border border-gray-800 bg-gray-950 p-2"
            >
              {network.addresses.map(({ interface: name, address }) => (
                <option key={`${name}-${address}`} value={address}>{name} ({address})</option>
              ))}
            </select>
          </label>
        )}

        {inviteUrl ? (
          <>
            <label htmlFor="room-invite-link" className="block font-medium text-gray-300">Room invitation link</label>
            <div className="flex gap-2">
              <input
                ref={linkInput}
                id="room-invite-link"
                readOnly
                value={inviteUrl}
                onFocus={event => event.target.select()}
                className="min-w-0 flex-1 rounded-lg border border-gray-800 bg-gray-950 px-3 py-2 font-mono text-xs text-cyan-300"
              />
              <button type="button" onClick={copyLink} className="action-primary">
                {copyStatus === inviteUrl ? <Check size={15} /> : <Copy size={15} />}
                Copy link
              </button>
            </div>
            <p role="status" className="text-xs text-cyan-300">{copyMessage}</p>
          </>
        ) : hostedBeta ? (
          isOwner ? <button type="button" disabled={creating} className="action-primary" onClick={createHostedInvite}>
            {creating ? 'Creating link…' : 'Create invite link'}
          </button> : <p className="text-gray-300">Ask the room owner for an invite link.</p>
        ) : (
          <p role="status" className="text-gray-300">
            {network.status === 'loading' ? 'Finding this computer’s network address…'
              : network.status === 'error' ? 'Could not reach the CodeTogether server. Check that both dev servers are running, then reopen this dialog.'
                : 'No network address found. Connect to Wi-Fi or a hotspot, then reopen this dialog.'}
          </p>
        )}
        {inviteError && <p role="alert" className="text-gray-300">{inviteError}</p>}

        {local && (
          <a href={`/room/${encodeURIComponent(roomId)}?invite=1`} target="_blank" rel="noreferrer" className="block text-sm text-cyan-300 hover:underline">
            Test joining on this computer
          </a>
        )}

        <div className="border-t border-gray-800 pt-3">
          <h4 className="flex items-center gap-2 font-semibold text-gray-300">
            <Users size={15} /> Online ({collaborators.length})
          </h4>
          <ul className="mt-2 space-y-1 text-gray-300">
            {collaborators.map(person => <li key={person.socketId || person.id}>{person.name}</li>)}
          </ul>
        </div>
      </div>
    </Modal>
  );
}
