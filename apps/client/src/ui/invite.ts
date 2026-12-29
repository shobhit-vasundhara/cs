import { INVITE_SECONDS, type LobbyServerMsg } from '@sandline/shared/net/lobby.ts';

type Invite = Extract<LobbyServerMsg, { t: 'invite' }>;

/** Invitation panel. Works by mouse in the menu and by J / K during a match, when the pointer is locked. */
export class InviteCard {
  onAnswer: ((i: Invite, yes: boolean) => void) | null = null;
  private readonly el = document.createElement('div');
  private cur: Invite | null = null;
  private timer = 0;

  constructor() {
    this.el.className = 'win invite-card hidden';
    this.el.setAttribute('role', 'alertdialog');
    this.el.innerHTML = '<h2><span>Game invitation</span></h2><p></p><div class="btns"><button data-y><kbd>J</kbd> Join</button><button data-n><kbd>K</kbd> Not now</button></div><div class="bar"><i></i></div>';
    this.el.querySelector('[data-y]')!.addEventListener('click', () => this.answer(true));
    this.el.querySelector('[data-n]')!.addEventListener('click', () => this.answer(false));
    document.body.appendChild(this.el);
  }

  show(i: Invite): void {
    if (this.cur && this.cur.id !== i.id) this.answer(false);
    this.cur = i;
    this.el.querySelector('p')!.textContent = `${i.from} invites you to a ${i.mode === 'tdm' ? 'team deathmatch' : 'bomb defusal'} match.`;
    this.el.classList.remove('hidden');
    const bar = this.el.querySelector<HTMLElement>('.bar i')!;
    bar.style.animation = 'none';
    void bar.offsetWidth; // restart the countdown bar
    bar.style.animation = `drain ${INVITE_SECONDS}s linear forwards`;
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.close(), INVITE_SECONDS * 1000);
  }

  answer(yes: boolean): void { const i = this.cur; if (!i) return; this.close(); this.onAnswer?.(i, yes); }
  private close(): void { clearTimeout(this.timer); this.cur = null; this.el.classList.add('hidden'); }
}
