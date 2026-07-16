export interface Buttons { up: boolean; down: boolean; left: boolean; right: boolean; }

export interface InputCommand {
  seq: number;
  tick: number;
  buttons: Buttons;
  aimAngle: number;
  fire: boolean;
}

export function nullInput(): InputCommand {
  return {
    seq: 0,
    tick: 0,
    buttons: { up: false, down: false, left: false, right: false },
    aimAngle: 0,
    fire: false,
  };
}
