/* global Phaser */
/** 玩家身份保存在会话中，重连后服务端仍识别同一玩家。 */
const player = sessionStorage.player ?? crypto.randomUUID();
sessionStorage.player = player;
let state = { ready: false, connected: false, player, attempts: 0, claims: 0, taken: false, winner: null };
/** 此场景通过真实 HTTP 操作权威道具，状态只由服务端推送。 */
class Contest extends Phaser.Scene {
  /** 指定场景标识。 */
  constructor() { super('contest'); }
  /** 安装按钮输入与服务端状态消费。 */
  create() {
    const item = this.add.circle(80, 70, 12, 0xe1aa35);
    const label = this.add.text(15, 10, '争抢道具');
    const events = new EventSource('/events');
    events.onmessage = event => {
      const world = JSON.parse(event.data);
      state = { ready: true, connected: true, player, attempts: world.attempts, claims: world.claims,
        taken: world.winner !== null, winner: world.winner, isWinner: world.winner === player };
      item.setVisible(!state.taken);
      label.setText(state.taken ? '已拾取' : '争抢道具');
    };
    events.onerror = () => { state.connected = false; };
    document.querySelector('#claim').addEventListener('click', () => {
      fetch('/claim', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ player }) });
    });
    globalThis.__WORKSHOP_PLAYTEST__ = { snapshot: () => ({ ...state }) };
  }
}
new Phaser.Game({ type: Phaser.CANVAS, width: 160, height: 120, parent: 'game', scene: Contest });
