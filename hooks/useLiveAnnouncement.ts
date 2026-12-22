import { createContext, useContext } from 'react';

export interface LiveAnnouncerContextValue {
  announcePolite: (message: string) => void;
  announceAssertive: (message: string) => void;
}

const noop = () => {};

export const LiveAnnouncerContext = createContext<LiveAnnouncerContextValue>({
  announcePolite: noop,
  announceAssertive: noop,
});

export function useLiveAnnouncement(): LiveAnnouncerContextValue {
  return useContext(LiveAnnouncerContext);
}
