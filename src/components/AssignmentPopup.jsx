import React, { useState } from 'react';
import { ClipboardList, X } from 'lucide-react';
import { useRoom } from '../context/RoomContext';

export default function AssignmentPopup() {
  const { assignmentNotices, setAssignmentTarget, setActiveTeamTab, setIsChatOpen, sessionRef } = useRoom();
  const [pending, setPending] = useState(null);
  const [failed, setFailed] = useState(null);
  const notice = assignmentNotices[0];

  async function handleNotice(open) {
    if (!notice || pending === notice.id) return;
    if (open) {
      setAssignmentTarget({ id: notice.taskId });
      setActiveTeamTab('assignments');
      setIsChatOpen(true);
    }
    setPending(notice.id);
    setFailed(null);
    try {
      const socket = sessionRef.current?.socket;
      if (!socket?.connected) throw new Error('Disconnected');
      const response = await socket.timeout(7000).emitWithAck('assignments:request', {
        action: 'dismiss-notice',
        noticeId: notice.id
      });
      if (!response?.dismissed) throw new Error('Could not dismiss');
    } catch {
      setFailed(notice.id);
    } finally {
      setPending(current => current === notice.id ? null : current);
    }
  }

  if (!notice) return null;
  return (
    <aside aria-label="Assignment notification" className="fixed left-3 right-3 top-16 z-50 rounded-xl border border-neutral-700 bg-neutral-950 p-4 text-white shadow-2xl animate-slide-up sm:left-auto sm:w-80">
      <div className="flex items-start gap-3">
        <ClipboardList size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
        <div role="status" className="min-w-0 flex-1">
          <p className="text-sm font-semibold">You have a new assignment</p>
          <p className="mt-1 break-words text-sm text-neutral-300">{notice.title}</p>
        </div>
        <button
          type="button"
          aria-label="Dismiss assignment notification"
          className="rounded-md p-1 text-neutral-400 hover:bg-neutral-800 hover:text-white disabled:opacity-50"
          disabled={pending === notice.id}
          onClick={() => handleNotice(false)}
        >
          <X size={16} />
        </button>
      </div>
      <div className="mt-3 flex items-center justify-between gap-2">
        <button type="button" className="action-primary" disabled={pending === notice.id} onClick={() => handleNotice(true)}>View task</button>
        {assignmentNotices.length > 1 && <p className="text-xs text-neutral-400">{assignmentNotices.length - 1} more</p>}
      </div>
      {failed === notice.id && <p role="alert" className="mt-2 text-xs text-neutral-300">Could not clear this notification. Try again after reconnecting.</p>}
    </aside>
  );
}
