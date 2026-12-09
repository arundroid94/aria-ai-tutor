// Aria status chip in the top bar: mini orb + state (was the right-column avatar panel). With the
// Anam video avatar on, her face plays in the board PiP (aria-pip.js).
import { $ } from '../ui.js';
import { AGENT_STATES } from '../config.js';
import { initAriaPip } from './aria-pip.js';

export function initAvatar({ onReserve } = {}) {
  const stage = $('#avatar-stage');
  const label = $('#avatar-state-label');
  const pip = initAriaPip({ onReserve: (r) => onReserve?.(r) });

  function setState(state) {
    const s = AGENT_STATES[state] || AGENT_STATES.idle;
    stage.dataset.state = AGENT_STATES[state] ? state : 'idle';
    label.textContent = s.label;
    stage.title = s.desc;
    pip.setState(stage.dataset.state);
  }

  /** { expected, track }: expected → strip + PiP ("joining…" until the first frame); neither → orb. */
  function setVideo({ expected, track }) {
    stage.dataset.video = track ? 'on' : expected ? 'wait' : 'off';
    pip.show({ expected, track });
  }

  setState('idle');
  return { setState, setVideo, get state() { return stage.dataset.state; } };
}
