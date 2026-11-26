/** STUDENT-EDITABLE: visuals, labels, layout, animations and themes. */
import type { GameEvent, PlayerState, Snapshot } from '../core/contracts';

type JoinHandler = (name: string, room: string, skin: number) => void;
export type PositionResolver = (player: PlayerState, snapshot: Snapshot, now: number) => { x: number; y: number } | null;

const TOTAL_SKINS = 13;

export type PlayerStats = {
  exp: number;
  totalKills: number;
  totalCloaks: number;
  maxCredits: number;
};

export const LEVEL_EXP_TABLE: number[] = [
  0,     60,   135,   225,   330,   455,   595,   755,   930,  1125, // Lv 1-10 (Lv 5 = 330, Lv 10 = 1125)
  1340, 1575,  1830,  2105,  2400,  2715,  3050,  3405,  3780,  4175, // Lv 11-20 (Lv 20 = 4175)
  4590, 5030,  5490,  5970,  6470,  6995,  7540,  8110,  8700,  9315  // Lv 21-30 (Lv 30 = 9315)
];

export function getLevelFromExp(exp: number): { level: number; currentExp: number; nextExp: number; pct: number } {
  let level = 1;
  while (level < 30 && exp >= LEVEL_EXP_TABLE[level]) {
    level++;
  }
  if (level >= 30) {
    return { level: 30, currentExp: exp, nextExp: LEVEL_EXP_TABLE[29], pct: 100 };
  }
  const base = LEVEL_EXP_TABLE[level - 1];
  const next = LEVEL_EXP_TABLE[level];
  const currentExp = exp - base;
  const needed = next - base;
  const pct = Math.min(100, Math.max(0, Math.round((currentExp / needed) * 100)));
  return { level, currentExp, nextExp: needed, pct };
}

export type Achievement = {
  skinId: number;
  title: string;
  desc: string;
  check: (stats: PlayerStats) => { unlocked: boolean; current: number; max: number; label: string };
};

const DEFAULT_SKIN_NAMES: Record<number, string> = {
  1: 'ChatBBQ',
  2: 'Gehihi',
  3: 'Coπlot',
  4: 'MetaWHO',
};

export const ACHIEVEMENTS: Achievement[] = [
  {
    skinId: 5,
    title: 'Incognito Rookie',
    desc: 'Activate Cloak 5 times',
    check: s => ({ unlocked: s.totalCloaks >= 5, current: s.totalCloaks, max: 5, label: `${Math.min(s.totalCloaks, 5)}/5` }),
  },
  {
    skinId: 6,
    title: 'Cyber Rookie',
    desc: 'Reach Level 5',
    check: s => {
      const { level } = getLevelFromExp(s.exp);
      return { unlocked: level >= 5, current: Math.min(s.exp, 330), max: 330, label: `Lv. ${level}/5` };
    },
  },
  {
    skinId: 7,
    title: 'Cyber Warrior',
    desc: 'Reach Level 10',
    check: s => {
      const { level } = getLevelFromExp(s.exp);
      return { unlocked: level >= 10, current: Math.min(s.exp, 1125), max: 1125, label: `Lv. ${level}/10` };
    },
  },
  {
    skinId: 8,
    title: 'Cyber Overlord',
    desc: 'Reach Level 20',
    check: s => {
      const { level } = getLevelFromExp(s.exp);
      return { unlocked: level >= 20, current: Math.min(s.exp, 4175), max: 4175, label: `Lv. ${level}/20` };
    },
  },
  {
    skinId: 9,
    title: 'AI Reaper',
    desc: 'Eliminate 15 opponents',
    check: s => ({ unlocked: s.totalKills >= 15, current: s.totalKills, max: 15, label: `${Math.min(s.totalKills, 15)}/15` }),
  },
  {
    skinId: 10,
    title: '404 Ghost',
    desc: 'Activate Cloak 10 times',
    check: s => ({ unlocked: s.totalCloaks >= 10, current: s.totalCloaks, max: 10, label: `${Math.min(s.totalCloaks, 10)}/10` }),
  },
  {
    skinId: 11,
    title: 'RAM Hoarder',
    desc: 'Hold 100 RAM in a single round',
    check: s => ({ unlocked: s.maxCredits >= 100, current: s.maxCredits, max: 100, label: `${Math.min(s.maxCredits, 100)}/100` }),
  },
  {
    skinId: 12,
    title: 'Data Billionaire',
    desc: 'Hold 250 RAM in a single round',
    check: s => ({ unlocked: s.maxCredits >= 250, current: s.maxCredits, max: 250, label: `${Math.min(s.maxCredits, 250)}/250` }),
  },
  {
    skinId: 13,
    title: 'Skynet Singularity',
    desc: 'Eliminate 40 opponents',
    check: s => ({ unlocked: s.totalKills >= 40, current: s.totalKills, max: 40, label: `${Math.min(s.totalKills, 40)}/40` }),
  },
];

type SkinInfo = {
  id: number;
  name: string;
  unlocked: boolean;
  requirement: string;
  image: HTMLImageElement | null;
};

const skinAssetsModules = (
  import.meta as unknown as {
    glob: (pattern: string, options: { eager: boolean; import: string }) => Record<string, string>;
  }
).glob('../assets/skin/*.{svg,png,jpg,jpeg,webp}', {
  eager: true,
  import: 'default',
});

function findSkinImg(index: number): HTMLImageElement | null {
  for (const [path, url] of Object.entries(skinAssetsModules)) {
    const match = path.match(/skin(\d+)\.(png|jpg|jpeg|webp|svg)$/i);
    if (match && Number(match[1]) === index) {
      const img = new Image();
      img.src = url;
      return img;
    }
  }
  return null;
}

const dropAssetsModules = (
  import.meta as unknown as {
    glob: (pattern: string, options: { eager: boolean; import: string }) => Record<string, string>;
  }
).glob('../assets/drops/*.{svg,png,jpg,jpeg,webp}', {
  eager: true,
  import: 'default',
});

function findDropImg(tier: 'small' | 'medium' | 'large'): HTMLImageElement | null {
  const pattern = tier === 'small' ? /4gbram/i : tier === 'medium' ? /8gbram/i : /16gbram/i;
  for (const [path, url] of Object.entries(dropAssetsModules)) {
    if (pattern.test(path)) {
      const img = new Image();
      img.src = url;
      return img;
    }
  }
  return null;
}

const dropImages: Record<'small' | 'medium' | 'large', HTMLImageElement | null> = {
  small: findDropImg('small'),
  medium: findDropImg('medium'),
  large: findDropImg('large'),
};

function drawImageContained(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  centerX: number,
  centerY: number,
  boxSize: number
): void {
  const rawW = img.naturalWidth || img.width || boxSize;
  const rawH = img.naturalHeight || img.height || boxSize;
  const scale = Math.min(boxSize / rawW, boxSize / rawH);
  const drawW = rawW * scale;
  const drawH = rawH * scale;
  ctx.drawImage(img, centerX - drawW / 2, centerY - drawH / 2, drawW, drawH);
}

export class GameUI {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private status: HTMLElement;
  private metrics: HTMLElement;
  private scoreboard: HTMLElement;
  private feed: HTMLElement;
  private roomLabel: HTMLElement;
  private currentRoomLabel: HTMLElement;

  private setupScreen: HTMLElement;
  private lobbyScreen: HTMLElement;
  private setupNameInput: HTMLInputElement;
  private setupRoomInput: HTMLInputElement;
  private carouselTrack: HTMLElement;
  private skinCounter: HTMLElement;
  private lockHint: HTMLElement;
  private confirmSetupBtn: HTMLButtonElement;
  private homeBtn: HTMLButtonElement;
  private playerLevelEl: HTMLElement;
  private playerExpTextEl: HTMLElement;
  private playerExpFillEl: HTMLElement;

  private achievementListEl: HTMLElement;
  private achievementBadgeEl: HTMLElement;

  private joinHandler: JoinHandler | null = null;
  private leaveHandler: (() => void) | null = null;
  private notifyInput?: () => void;
  private positionResolver?: PositionResolver;

  private keys = new Set<string>();
  private pendingCloak = false;
  private snapshot: Snapshot | null = null;
  private ownId = '';
  private width = 960;
  private height = 600;
  private rtt = 0;
  private seenEvents = new Set<number>();

  private skins: SkinInfo[] = Array.from({ length: TOTAL_SKINS }, (_, i) => {
    const id = i + 1;
    const isDefault = id <= 4;
    const defaultName = DEFAULT_SKIN_NAMES[id] ?? `Skin #${id}`;
    const ach = ACHIEVEMENTS.find(a => a.skinId === id);

    return {
      id,
      name: isDefault ? defaultName : (ach?.title ?? `Skin #${id}`),
      unlocked: isDefault,
      requirement: isDefault ? 'Default AI Model' : (ach?.desc ?? 'Achievement required'),
      image: findSkinImg(id),
    };
  });

  private focusedSkinIdx = 0;
  private selectedSkinIdx = 0;

  constructor(mount: HTMLElement) {
    mount.innerHTML = `
      <div class="shell">
        <header class="topbar"><div><span class="eyebrow">COMPUTER NETWORKS · ASSIGNMENT 1</span>
          <h1>RAM Tokenization<span class="accent">!</span></h1>
          <p>Eat all the RAM to become the best AI model. Design the network.</p></div>
          <div class="signal"><span class="signal-dot"></span><span id="status">Not connected</span></div>
        </header>

        <section id="setup-screen" class="setup-screen">
          <aside class="achievement-sidebar">
            <div class="achievement-sidebar-header">
              <h3>🏆 Achievements</h3>
              <span id="achievement-badge" class="achievement-summary-badge">0 / 9 UNLOCKED</span>
            </div>
            <div id="achievement-list" class="achievement-list"></div>
          </aside>

          <div class="setup-main-card">
            <h2>Player Setup</h2>
            <p class="setup-subtitle">Setup your player and customize your AI core before joining</p>

            <div class="player-profile-badge">
              <div class="profile-level-badge">
                <span class="level-label">LVL</span>
                <strong id="player-level" class="level-num">1</strong>
              </div>
              <div class="profile-exp-info">
                <div class="exp-text-row">
                  <span class="exp-title">Player's Level</span>
                  <span id="player-exp-text" class="exp-values">0 / 60 EXP (0%)</span>
                </div>
                <div class="profile-exp-bar">
                  <div id="player-exp-fill" class="profile-exp-fill" style="width: 0%;"></div>
                </div>
              </div>
            </div>
            
            <div class="setup-form-grid">
              <div class="setup-input-group">
                <label for="setup-player-name">Player's Name</label>
                <input id="setup-player-name" maxlength="18" value="Player" autocomplete="off" placeholder="Enter name..." />
              </div>
              <div class="setup-input-group">
                <label for="setup-room-name">Room</label>
                <input id="setup-room-name" maxlength="20" value="main" autocomplete="off" placeholder="Room name..." />
              </div>
            </div>

            <div class="setup-Pagination" id="skin-counter">Skin 1 / ${TOTAL_SKINS}</div>
            <div class="carousel-wrapper">
              <button type="button" id="skin-prev" class="carousel-nav" aria-label="Previous skin">&#10094;</button>
              <div class="carousel-viewport">
                <div id="carousel-track" class="carousel-track"></div>
              </div>
              <button type="button" id="skin-next" class="carousel-nav" aria-label="Next skin">&#10095;</button>
            </div>
            <div id="skin-lock-hint" class="skin-lock-hint"></div>
            <button type="button" id="confirm-setup-btn" class="start-btn">Start Game</button>
          </div>
        </section>

        <div id="lobby-screen" class="hidden_screen">
          <section class="toolbar">
            <div class="toolbar-room-badge">ROOM: <strong id="current-room-label">main</strong></div>
            <button id="rejoin-btn" class="secondary">Rejoin</button>
            <button id="home-btn" class="secondary">Back to setup</button>
            <div class="stats" id="metrics">RTT — · Tick —</div>
          </section>
          <div class="main-grid">
            <div class="game-column">
              <div class="arena"><canvas id="arena" width="960" height="600" aria-label="Game arena"></canvas>
                <div class="arena-corner">ROOM <span id="room-label">—</span></div></div>
              <div class="hint"><strong>WASD / ARROW KEYS</strong> Move <i>·</i> <strong>SPACE</strong> Cloak for 3s (5 credits) <i>·</i> Collect RAMs and outgrow rivals</div>
            </div>
            <aside><section class="panel"><h2>Players</h2><div id="scoreboard" class="scores"><p class="empty">Join a room to play.</p></div></section>
            <section class="panel"><h2>Game events</h2><div id="feed" class="feed"><p class="empty">Events will appear here.</p></div></section>
            <section class="panel"><h2>Network lab</h2><p>Baseline: JSON messages over WebSocket.</p><p class="muted">Edit the transport and protocol implementation to compare other networking strategies.</p></section></aside>
          </div>
        </div>
      </div>`;

    this.canvas = mount.querySelector('#arena')!;
    this.ctx = this.canvas.getContext('2d')!;
    this.status = mount.querySelector('#status')!;
    this.metrics = mount.querySelector('#metrics')!;
    this.scoreboard = mount.querySelector('#scoreboard')!;
    this.feed = mount.querySelector('#feed')!;
    this.roomLabel = mount.querySelector('#room-label')!;
    this.currentRoomLabel = mount.querySelector('#current-room-label')!;
    this.setupScreen = mount.querySelector('#setup-screen')!;
    this.lobbyScreen = mount.querySelector('#lobby-screen')!;
    this.setupNameInput = mount.querySelector('#setup-player-name')!;
    this.setupRoomInput = mount.querySelector('#setup-room-name')!;
    this.carouselTrack = mount.querySelector('#carousel-track')!;
    this.skinCounter = mount.querySelector('#skin-counter')!;
    this.lockHint = mount.querySelector('#skin-lock-hint')!;
    this.confirmSetupBtn = mount.querySelector('#confirm-setup-btn')!;
    this.homeBtn = mount.querySelector('#home-btn')!;
    this.achievementListEl = mount.querySelector('#achievement-list')!;
    this.achievementBadgeEl = mount.querySelector('#achievement-badge')!;
    this.achievementBadgeEl = mount.querySelector('#achievement-badge')!;
    this.playerLevelEl = mount.querySelector('#player-level')!;
    this.playerExpTextEl = mount.querySelector('#player-exp-text')!;
    this.playerExpFillEl = mount.querySelector('#player-exp-fill')!;

    this.initCarousel(mount);

    document.addEventListener('keydown', e => {
      if (e.target instanceof HTMLInputElement) return;
      const key = e.key.toLowerCase();
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(key)) e.preventDefault();
      this.keys.add(key);
      if (key === ' ' && !e.repeat) this.pendingCloak = true;
      this.notifyInput?.();
    });
    document.addEventListener('keyup', e => {
      this.keys.delete(e.key.toLowerCase());
      this.notifyInput?.();
    });
    window.addEventListener('blur', () => this.keys.clear());
  }

  getPlayerStats(): PlayerStats {
    try {
      const raw = localStorage.getItem('tag_lagged_player_stats');
      if (raw) return JSON.parse(raw);
    } catch {}
    return { exp: 0, totalKills: 0, totalCloaks: 0, maxCredits: 0 };
  }

  refreshAchievements(): void {
    const stats = this.getPlayerStats();
    let unlockedCount = 0;

     const { level, currentExp, nextExp, pct } = getLevelFromExp(stats.exp);
    this.playerLevelEl.textContent = String(level);
    if (level >= 30) {
      this.playerExpTextEl.textContent = `${stats.exp.toLocaleString()} EXP (MAX LEVEL)`;
      this.playerExpFillEl.style.width = '100%';
    } else {
      this.playerExpTextEl.textContent = `${currentExp.toLocaleString()} / ${nextExp.toLocaleString()} EXP (${pct}%)`;
      this.playerExpFillEl.style.width = `${pct}%`;
    }

    for (let i = 0; i < TOTAL_SKINS; i++) {
      const skinId = i + 1;
      if (skinId <= 4) {
        this.skins[i].unlocked = true;
      } else {
        const ach = ACHIEVEMENTS.find(a => a.skinId === skinId);
        if (ach) {
          const res = ach.check(stats);
          this.skins[i].unlocked = res.unlocked;
          if (res.unlocked) unlockedCount++;
        }
      }
    }

    this.achievementBadgeEl.textContent = `${unlockedCount} / 9 UNLOCKED`;

    this.achievementListEl.replaceChildren(
      ...ACHIEVEMENTS.map(ach => {
        const res = ach.check(stats);
        const skinIdx = ach.skinId - 1;
        const skinImg = this.skins[skinIdx].image;
        const pct = Math.min(100, Math.max(0, Math.round((res.current / res.max) * 100)));

        const item = document.createElement('div');
        item.className = `achievement-item ${res.unlocked ? 'unlocked' : ''}`;
        item.title = `Click to preview ${ach.title}`;

        item.innerHTML = `
          <div class="achievement-thumb">
            ${skinImg ? `<img src="${skinImg.src}" alt="${ach.title}" />` : `<span>#${ach.skinId}</span>`}
          </div>
          <div class="achievement-info">
            <div class="achievement-title">${ach.title}</div>
            <div class="achievement-desc">${ach.desc}</div>
            <div class="achievement-progress-wrap">
              <div class="achievement-progress-bar">
                <div class="achievement-progress-fill" style="width: ${pct}%"></div>
              </div>
              <span class="achievement-status-tag">${res.unlocked ? '✨ UNLOCKED' : res.label}</span>
            </div>
          </div>
        `;

        item.addEventListener('click', () => this.focusSkin(skinIdx));
        return item;
      })
    );

    this.updateCarouselCards();
    this.focusSkin(this.focusedSkinIdx);
  }

  private updateCarouselCards(): void {
    const cards = this.carouselTrack.querySelectorAll('.skin-card');
    cards.forEach((card, idx) => {
      const unlocked = this.skins[idx].unlocked;
      card.className = `skin-card ${unlocked ? '' : 'locked'} ${idx === this.focusedSkinIdx ? 'active' : ''}`;
      const statusEl = card.querySelector('.skin-status');
      if (statusEl) statusEl.textContent = unlocked ? 'Unlocked' : 'Locked';
      const lockBadge = card.querySelector('.lock-badge');
      if (lockBadge) (lockBadge as HTMLElement).style.display = unlocked ? 'none' : 'block';
    });
  }

  private initCarousel(mount: HTMLElement): void {
    this.carouselTrack.replaceChildren(
      ...this.skins.map((skin, idx) => {
        const card = document.createElement('div');
        card.className = `skin-card ${skin.unlocked ? '' : 'locked'}`;
        card.dataset.index = String(idx);

        const preview = document.createElement('div');
        preview.className = 'skin-preview';
        if (skin.image) {
          const img = document.createElement('img');
          img.src = skin.image.src;
          img.alt = skin.name;
          preview.append(img);
        } else {
          const fallback = document.createElement('span');
          fallback.className = 'skin-fallback';
          fallback.textContent = `#${skin.id}`;
          preview.append(fallback);
        }

        const lock = document.createElement('div');
        lock.className = 'lock-badge';
        lock.textContent = '🔒';
        lock.style.display = skin.unlocked ? 'none' : 'block';
        preview.append(lock);

        const title = document.createElement('div');
        title.className = 'skin-title';
        title.textContent = skin.name;

        const status = document.createElement('div');
        status.className = 'skin-status';
        status.textContent = skin.unlocked ? 'Unlocked' : 'Locked';

        card.append(preview, title, status);
        card.addEventListener('click', () => this.focusSkin(idx));
        return card;
      })
    );

    mount.querySelector('#skin-prev')!.addEventListener('click', () => {
      this.focusSkin((this.focusedSkinIdx - 1 + this.skins.length) % this.skins.length);
    });
    mount.querySelector('#skin-next')!.addEventListener('click', () => {
      this.focusSkin((this.focusedSkinIdx + 1) % this.skins.length);
    });

    this.confirmSetupBtn.addEventListener('click', () => {
      const current = this.skins[this.focusedSkinIdx];
      if (!current.unlocked) return;
      this.selectedSkinIdx = this.focusedSkinIdx;
      const chosenName = this.setupNameInput.value.trim() || 'Player';
      const chosenRoom = this.setupRoomInput.value.trim() || 'main';
      const chosenSkin = this.skins[this.selectedSkinIdx].id;

      this.showLobbyScreen();
      if (this.joinHandler) {
        this.joinHandler(chosenName, chosenRoom, chosenSkin);
      }
    });

    this.homeBtn.addEventListener('click', () => {
      if (this.leaveHandler) {
        this.leaveHandler();
      }
      this.snapshot = null;
      this.ownId = '';
      this.lobbyScreen.classList.add('hidden_screen');
      this.setupScreen.classList.remove('hidden_screen');
      this.refreshAchievements();
      this.focusSkin(this.selectedSkinIdx);
    });

    this.refreshAchievements();
    this.focusSkin(0);
  }

  showLobbyScreen(): void {
    this.setupScreen.classList.add('hidden_screen');
    this.lobbyScreen.classList.remove('hidden_screen');
  }

  setSkin(id: number): void {
    const idx = this.skins.findIndex(s => s.id === id);
    if (idx !== -1 && this.skins[idx].unlocked) {
      this.focusSkin(idx);
    }
  }

  getSelectedSkin(): number {
    return this.skins[this.selectedSkinIdx].id;
  }

  private focusSkin(index: number): void {
    this.focusedSkinIdx = index;
    const current = this.skins[index];
    const cardStep = 146;
    const centerOffset = 175;
    const translateX = centerOffset - index * cardStep;
    this.carouselTrack.style.transform = `translateX(${translateX}px)`;

    const cards = this.carouselTrack.querySelectorAll('.skin-card');
    cards.forEach((card, i) => {
      card.classList.toggle('active', i === index);
    });

    this.skinCounter.textContent = `Skin ${index + 1} / ${this.skins.length}`;

    if (current.unlocked) {
      this.selectedSkinIdx = index;
      this.lockHint.textContent = '✨ You can use this skin now!';
      this.lockHint.style.color = '#45d7b3';
      this.confirmSetupBtn.disabled = false;
    } else {
      this.lockHint.textContent = `🔒 ${current.requirement}`;
      this.lockHint.style.color = '#ff8a9e';
      this.confirmSetupBtn.disabled = true;
    }
  }

  onJoin(fn: JoinHandler): void { this.joinHandler = fn; }
  onRejoin(fn: () => void): void { document.getElementById('rejoin-btn')!.addEventListener('click', fn); }
  onLeave(fn: () => void): void { this.leaveHandler = fn; }
  onInputChange(fn: () => void): void { this.notifyInput = fn; }
  setPositionResolver(fn: PositionResolver): void { this.positionResolver = fn; }

  setWorldSize(width: number, height: number): void { this.width = width; this.height = height; }
  setPlayerId(id: string): void { this.ownId = id; this.seenEvents.clear(); this.snapshot = null; }
  setRoom(room: string): void { 
    this.roomLabel.textContent = room; 
    if (this.currentRoomLabel) {
      this.currentRoomLabel.textContent = room;
    }
  }
  setStatus(status: string): void { this.status.textContent = status; }
  setRtt(value: number): void { this.rtt = value; this.updateStats(); }

  readInput(): { dx: number; dy: number; cloak: boolean } {
    const on = (...names: string[]) => names.some(n => this.keys.has(n));
    const dx = Number(on('d', 'arrowright')) - Number(on('a', 'arrowleft'));
    const dy = Number(on('s', 'arrowdown')) - Number(on('w', 'arrowup'));
    const cloak = this.pendingCloak;
    this.pendingCloak = false;
    // Only four cardinal directions (no diagonal).
    return { dx: dx !== 0 ? dx : 0, dy: dx !== 0 ? 0 : dy, cloak };
  }

  update(snapshot: Snapshot): void {
    this.snapshot = snapshot;
    this.updateStats();
    this.updateScoreboard();
    this.updateFeed(snapshot.events);
    if (snapshot.phase === 'waiting') this.setStatus('Waiting for at least two players...');
    else if (snapshot.phase === 'finished') this.setStatus(snapshot.winner === this.ownId ? 'You win!' : 'Round finished — rejoin to play again');
    else if (snapshot.players.find(p => p.id === this.ownId)?.alive === false) this.setStatus('Eliminated — click Rejoin');
    else this.setStatus(`Round ${snapshot.round} running`);
  }

  private updateStats(): void {
    this.metrics.textContent = `App RTT ${this.rtt ? this.rtt.toFixed(0) + ' ms' : '—'}  ·  Tick ${this.snapshot?.tick ?? '—'}  ·  Players ${this.snapshot?.players.length ?? 0}`;
  }

  private updateScoreboard(): void {
    const players = [...(this.snapshot?.players ?? [])].sort((a, b) => b.credits - a.credits);
    this.scoreboard.replaceChildren(...players.map((player, i) => {
      const entry = document.createElement('div');
      entry.className = `score-row ${player.id === this.ownId ? 'mine' : ''}`;
      const index = document.createElement('span'); index.textContent = `#${i + 1}`;
      const name = document.createElement('span'); name.textContent = player.name;
      const score = document.createElement('strong'); score.textContent = `${player.credits}`;
      entry.append(index, name, score);
      return entry;
    }));
  }

  private updateFeed(events: GameEvent[]): void {
    const players = new Map(this.snapshot?.players.map(p => [p.id, p.name]) ?? []);
    for (const event of events) {
      if (this.seenEvents.has(event.id)) continue;
      this.seenEvents.add(event.id);
      const line = document.createElement('p');
      const actor = players.get(event.actor ?? '') ?? 'A player';
      line.textContent = event.type === 'collect'
        ? `${actor} collected ${event.tier} (+${event.value})`
        : event.type === 'kill' ? `${actor} eliminated ${players.get(event.target ?? '') ?? 'a player'}`
        : event.type === 'cloak' ? `${actor} activated cloak`
        : event.type === 'start' ? `Round ${event.round} started`
        : event.type === 'finish' ? 'Round finished'
        : `${event.type}: ${actor}`;
      this.feed.prepend(line);
    }
    while (this.feed.children.length > 7) this.feed.lastElementChild?.remove();
    if (this.seenEvents.size > 1000) this.seenEvents.clear();
  }

  start(): void { const render = () => { this.draw(); requestAnimationFrame(render); }; requestAnimationFrame(render); }

  private draw(): void {
    const ctx = this.ctx, w = this.canvas.width, h = this.canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#130464'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#3319C6'; ctx.lineWidth = 1;
    for (let x = 0; x < w; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
    for (let y = 0; y < h; y += 40) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
    if (!this.snapshot) {
      ctx.fillStyle = '#a4b5ce'; ctx.font = '600 22px system-ui'; ctx.textAlign = 'center';
      ctx.fillText('JOIN A ROOM TO PLAY', w / 2, h / 2); ctx.textAlign = 'left'; return;
    }
    const sx = w / this.width, sy = h / this.height;
    const now = performance.now();

    for (const item of this.snapshot.items) {
      const x = item.x * sx, y = item.y * sy;
      const r = item.radius * sx;
      const size = r * 2;
      const dropImg = dropImages[item.tier];

      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = item.tier === 'large' ? '#ff7b5433' : item.tier === 'medium' ? '#ffd15c33' : '#00BC9733';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = item.tier === 'large' ? '#ff7b54' : item.tier === 'medium' ? '#ffd15c' : '#00BC97';
      ctx.stroke();
      ctx.clip();
      if (dropImg && dropImg.complete && (dropImg.naturalWidth > 0 || dropImg.width > 0)) {
        drawImageContained(ctx, dropImg, x, y, size * 0.95);
      } else {
        ctx.beginPath();
        ctx.arc(x, y, r * 0.7, 0, Math.PI * 2);
        ctx.fillStyle = item.tier === 'large' ? '#ff7b54' : item.tier === 'medium' ? '#ffd15c' : '#00BC97';
        ctx.fill();
      }
      ctx.restore();
    }

    for (const player of this.snapshot.players) {
      if (!player.alive) continue;
      const pos = this.positionResolver ? this.positionResolver(player, this.snapshot, now) : null;
      const x = (pos ? pos.x : player.x) * sx;
      const y = (pos ? pos.y : player.y) * sy;
      const r = player.radius * sx;
      const size = r * 2;
      const isMe = player.id === this.ownId;
      const skinId = player.skin ?? (isMe ? this.skins[this.selectedSkinIdx].id : 1);
      const skin = this.skins[(skinId - 1 + TOTAL_SKINS) % TOTAL_SKINS];

      ctx.save();
      if (player.invisible) {
        ctx.globalAlpha = 0.4;
      }
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = isMe ? '#43dcb322' : '#63a5f322';
      ctx.fill();
      ctx.lineWidth = isMe ? 3 : 2;
      ctx.strokeStyle = player.invisible ? '#ba9aff' : isMe ? '#43dcb3' : '#c4dcff88';
      ctx.stroke();

      if (skin?.image && skin.image.complete && (skin.image.naturalWidth > 0 || skin.image.width > 0)) {
        drawImageContained(ctx, skin.image, x, y, size * 0.85);
      } else {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = isMe ? '#43dcb3' : '#63a5f3';
        ctx.fill();
      }
      ctx.restore();

      ctx.font = '600 13px system-ui';
      ctx.textAlign = 'center';
      ctx.fillStyle = isMe ? '#43dcb3' : '#eaf2ff';
      ctx.fillText(player.name, x, y - r - 8);
      ctx.textAlign = 'left';
    }
  }
}