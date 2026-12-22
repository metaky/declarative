import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LiveAnnouncerContext } from '../hooks/useLiveAnnouncement';

const APPLY_DELAY_MS = 50;
const CLEAR_DELAY_MS = 1000;

interface ChannelTimers {
  applyId: number | null;
  clearId: number | null;
}

export interface LiveAnnouncerProviderProps {
  children: React.ReactNode;
}

/**
 * Provides app-wide polite and assertive screen-reader live announcements
 * backed by two persistent visually hidden (sr-only) DOM regions.
 */
export const LiveAnnouncerProvider: React.FC<LiveAnnouncerProviderProps> = ({ children }) => {
  const [politeMessage, setPoliteMessage] = useState('');
  const [assertiveMessage, setAssertiveMessage] = useState('');

  const politeTimersRef = useRef<ChannelTimers>({ applyId: null, clearId: null });
  const assertiveTimersRef = useRef<ChannelTimers>({ applyId: null, clearId: null });

  const clearChannelTimers = useCallback((timers: ChannelTimers) => {
    if (typeof window === 'undefined') return;
    if (timers.applyId !== null) {
      window.clearTimeout(timers.applyId);
      timers.applyId = null;
    }
    if (timers.clearId !== null) {
      window.clearTimeout(timers.clearId);
      timers.clearId = null;
    }
  }, []);

  useEffect(() => {
    const politeTimers = politeTimersRef.current;
    const assertiveTimers = assertiveTimersRef.current;
    return () => {
      clearChannelTimers(politeTimers);
      clearChannelTimers(assertiveTimers);
    };
  }, [clearChannelTimers]);

  const scheduleAnnouncement = useCallback(
    (
      message: string,
      setMessage: React.Dispatch<React.SetStateAction<string>>,
      timersRef: React.MutableRefObject<ChannelTimers>
    ) => {
      if (typeof window === 'undefined') return;
      const trimmed = message.trim();
      if (!trimmed) return;

      const timers = timersRef.current;
      clearChannelTimers(timers);
      setMessage('');

      timers.applyId = window.setTimeout(() => {
        timers.applyId = null;
        setMessage(trimmed);
        timers.clearId = window.setTimeout(() => {
          timers.clearId = null;
          setMessage('');
        }, CLEAR_DELAY_MS);
      }, APPLY_DELAY_MS);
    },
    [clearChannelTimers]
  );

  const announcePolite = useCallback(
    (message: string) => {
      scheduleAnnouncement(message, setPoliteMessage, politeTimersRef);
    },
    [scheduleAnnouncement]
  );

  const announceAssertive = useCallback(
    (message: string) => {
      scheduleAnnouncement(message, setAssertiveMessage, assertiveTimersRef);
    },
    [scheduleAnnouncement]
  );

  const contextValue = useMemo(
    () => ({
      announcePolite,
      announceAssertive,
    }),
    [announcePolite, announceAssertive]
  );

  return (
    <LiveAnnouncerContext.Provider value={contextValue}>
      {children}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
        data-testid="live-announcer-polite"
      >
        {politeMessage}
      </div>
      <div
        role="alert"
        aria-live="assertive"
        aria-atomic="true"
        className="sr-only"
        data-testid="live-announcer-assertive"
      >
        {assertiveMessage}
      </div>
    </LiveAnnouncerContext.Provider>
  );
};
