import type { Buttons, Vec2 } from '@blast/shared';

export interface ControlSample {
  buttons: Buttons;
  aimAngle: number;
  fire: boolean;
}

interface Stick { pointerId: number; start: Vec2; cur: Vec2; }

const STICK_RADIUS = 70;      // px of drag for full deflection
const MOVE_THRESHOLD = 0.3;   // deflection before a direction registers
const FIRE_THRESHOLD = 0.6;   // aim-stick deflection that fires

export class Controls {
  private keys = new Set<string>();
  private mouse: Vec2 = { x: 0, y: 0 };
  private mouseDown = false;
  private usingTouch = false;
  private moveStick: Stick | null = null;
  private aimStick: Stick | null = null;
  private lastAim = 0;
  private toWorld: (x: number, y: number) => Vec2 = (x, y) => ({ x, y });
  private listeners: AbortController | null = null;

  attach(el: HTMLElement, toWorld: (clientX: number, clientY: number) => Vec2): void {
    this.detach();
    this.toWorld = toWorld;
    const ctrl = new AbortController();
    this.listeners = ctrl;
    const opts = { signal: ctrl.signal };
    window.addEventListener('keydown', (e) => this.keys.add(e.code), opts);
    window.addEventListener('keyup', (e) => this.keys.delete(e.code), opts);
    el.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') {
        this.usingTouch = true;
        const stick: Stick = {
          pointerId: e.pointerId,
          start: { x: e.clientX, y: e.clientY },
          cur: { x: e.clientX, y: e.clientY },
        };
        if (e.clientX < window.innerWidth / 2) this.moveStick = stick;
        else this.aimStick = stick;
      } else {
        this.mouseDown = true;
        this.mouse = { x: e.clientX, y: e.clientY };
      }
    }, opts);
    window.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') {
        if (this.moveStick?.pointerId === e.pointerId) this.moveStick.cur = { x: e.clientX, y: e.clientY };
        if (this.aimStick?.pointerId === e.pointerId) this.aimStick.cur = { x: e.clientX, y: e.clientY };
      } else {
        this.mouse = { x: e.clientX, y: e.clientY };
      }
    }, opts);
    const release = (e: PointerEvent) => {
      if (this.moveStick?.pointerId === e.pointerId) this.moveStick = null;
      if (this.aimStick?.pointerId === e.pointerId) this.aimStick = null;
      if (e.pointerType !== 'touch') this.mouseDown = false;
    };
    window.addEventListener('pointerup', release, opts);
    window.addEventListener('pointercancel', release, opts);
    el.addEventListener('contextmenu', (e) => e.preventDefault(), opts);
  }

  /** Remove every listener attach() registered. Safe to call when not attached. */
  detach(): void {
    this.listeners?.abort();
    this.listeners = null;
  }

  sample(playerPos: Vec2): ControlSample {
    if (this.usingTouch) return this.sampleTouch();
    const buttons: Buttons = {
      up: this.keys.has('KeyW') || this.keys.has('ArrowUp'),
      down: this.keys.has('KeyS') || this.keys.has('ArrowDown'),
      left: this.keys.has('KeyA') || this.keys.has('ArrowLeft'),
      right: this.keys.has('KeyD') || this.keys.has('ArrowRight'),
    };
    const m = this.toWorld(this.mouse.x, this.mouse.y);
    this.lastAim = Math.atan2(m.y - playerPos.y, m.x - playerPos.x);
    return { buttons, aimAngle: this.lastAim, fire: this.mouseDown };
  }

  private sampleTouch(): ControlSample {
    let buttons: Buttons = { up: false, down: false, left: false, right: false };
    if (this.moveStick) {
      const dx = (this.moveStick.cur.x - this.moveStick.start.x) / STICK_RADIUS;
      const dy = (this.moveStick.cur.y - this.moveStick.start.y) / STICK_RADIUS;
      buttons = {
        up: dy < -MOVE_THRESHOLD,
        down: dy > MOVE_THRESHOLD,
        left: dx < -MOVE_THRESHOLD,
        right: dx > MOVE_THRESHOLD,
      };
    }
    let fire = false;
    if (this.aimStick) {
      const dx = this.aimStick.cur.x - this.aimStick.start.x;
      const dy = this.aimStick.cur.y - this.aimStick.start.y;
      const mag = Math.hypot(dx, dy);
      if (mag > 8) this.lastAim = Math.atan2(dy, dx);
      fire = mag > STICK_RADIUS * FIRE_THRESHOLD;
    }
    return { buttons, aimAngle: this.lastAim, fire };
  }
}
