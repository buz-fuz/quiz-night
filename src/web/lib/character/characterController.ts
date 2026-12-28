// The quiz host's remote control. The app calls characterController.play("correct") and so on;
// whichever QuizHost component is on screen listens and acts it out. The app never touches
// Three.js, and calls made while the host is hidden, loading or switched off are simply dropped.

import type { CharacterAction } from "./characterTypes";

type Listener = (action: CharacterAction) => void;

/** Higher wins: a lower-priority action doesn't cut into a higher one that is still playing. */
export const ACTION_PRIORITY: Record<CharacterAction, number> = {
  idle: 0,
  thinking: 1,
  welcome: 2,
  surprised: 2,
  correct: 2,
  incorrect: 2,
  celebrate: 3,
  toast: 4,
};

class CharacterController {
  private listeners = new Set<Listener>();

  /** Ask the host to act something out. */
  play(action: CharacterAction) {
    for (const l of this.listeners) l(action);
  }

  /** For the host component: hear every play() call. Returns an unsubscribe function. */
  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

export const characterController = new CharacterController();
