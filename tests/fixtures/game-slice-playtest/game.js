/* global Phaser */

/** 正式样板场景拥有拾取、失败与重试。浏览器探针只读此场景的状态。 */
class PickUpScene extends Phaser.Scene {
  /** 建立场景时入口仍停在菜单。 */
  constructor() {
    super('pickup');
    this.state = 'menu';
    this.position = 0;
    this.score = 0;
  }

  /** 将候选资源接入同一个 texture 槽，切换候选不改变输入与规则。 */
  preload() {
    const candidate = location.pathname.endsWith('/refined/') ? 'refined' : 'baseline';
    this.load.json('collectible', `/${candidate}.json`);
  }

  /** 连接正式的 Phaser 键盘事件和页面上的入口按钮。 */
  create() {
    this.asset = this.cache.json.get('collectible');
    const source = this.make.graphics({ add: false });
    source.fillStyle(this.asset.fill);
    source.fillCircle(8, 8, this.asset.radius);
    source.generateTexture('collectible', 16, 16);
    source.destroy();
    this.item = this.add.image(100, 74, 'collectible');
    this.player = this.add.circle(24, 74, 10, 0x494fda);
    this.display = this.add.text(18, 12, '进入关卡');

    document.querySelector('#start').addEventListener('click', () => {
      if (this.state === 'menu') this.restartRun();
    });
    document.querySelector('#retry').addEventListener('click', () => {
      if (this.state === 'failed' || this.state === 'won') this.restartRun();
    });
    this.input.keyboard.on('keydown', (event) => {
      // 游戏键盘操作在场景消费，避免空格同时激活仍聚焦的入口按钮。
      if (event.code === 'ArrowRight' || event.code === 'Space') event.preventDefault();
      this.applyInput(event.code);
    });
    this.refresh();

    globalThis.__WORKSHOP_PLAYTEST__ = {
      /** 从正式规则与已加载的资源读取探针，测试不能通过它改变场景。 */
      snapshot: () => ({
        ready: this.textures.exists('collectible'),
        state: this.state,
        position: this.position,
        score: this.score,
        assetVersion: this.asset.version,
      }),
    };
  }

  /** 正常入口和失败重试共用一套状态初始化。 */
  restartRun() {
    this.state = 'playing';
    this.position = 0;
    this.score = 0;
    this.refresh();
  }

  /** 在 Phaser 键盘事件中处理一步移动与一次拾取。 */
  applyInput(code) {
    if (this.state !== 'playing') return;
    if (code === 'ArrowRight') this.position = 1;
    if (code === 'Space') {
      // 一次结算后离开 playing，避免反复按键重复发放奖励。
      this.state = this.position === 1 ? 'won' : 'failed';
      this.score = this.state === 'won' ? 1 : 0;
    }
    this.refresh();
  }

  /** 让 Canvas 显示当前规则结果，呈现不负责改变规则。 */
  refresh() {
    this.player.setX(this.position === 1 ? 100 : 24);
    this.item.setVisible(this.state !== 'won');
    this.display.setText(`${this.state} · ${this.score}`);
  }
}

new Phaser.Game({ type: Phaser.CANVAS, parent: 'game', width: 240, height: 130, scene: [PickUpScene] });
