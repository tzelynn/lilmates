import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { AccessoryFrameUris, CatAsset } from './types';
import { REWARD_INTERVAL, StateManager } from './stateManager';
import { GachaSystem } from './gachaSystem';

export class CatViewProvider implements vscode.WebviewViewProvider {
  private view?: vscode.WebviewView;
  private extensionUri: vscode.Uri;
  private catalogue: CatAsset[];
  private stateManager: StateManager;
  private gachaSystem: GachaSystem;

  // Coalesce the type-count display update so fast typing doesn't post a
  // message per keystroke. The underlying count in StateManager stays exact;
  // only the displayed number is throttled.
  private static readonly TYPE_COUNT_THROTTLE_MS = 250;
  private typeCountTimer?: ReturnType<typeof setTimeout>;

  constructor(
    extensionUri: vscode.Uri,
    catalogue: CatAsset[],
    stateManager: StateManager,
    gachaSystem: GachaSystem
  ) {
    this.extensionUri = extensionUri;
    this.catalogue = catalogue;
    this.stateManager = stateManager;
    this.gachaSystem = gachaSystem;
  }

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(this.extensionUri, 'assets'),
        vscode.Uri.joinPath(this.extensionUri, 'media'),
      ],
    };

    webviewView.webview.html = this.getHtmlForWebview(webviewView.webview);

    webviewView.webview.onDidReceiveMessage((message) => {
      this.handleMessage(message);
    });

    webviewView.onDidChangeVisibility(() => {
      if (webviewView.visible) {
        this.sendInit();
      }
    });
  }

  advanceFrame(): void {
    this.view?.webview.postMessage({ type: 'advance-frame' });
  }

  /**
   * Called after each type-count increment. If the threshold has been
   * reached and there are items left, auto-pull and show the reward;
   * otherwise just push the new count to the webview.
   */
  handleTypeCountChanged(): void {
    if (this.gachaSystem.canPull()) {
      const item = this.gachaSystem.pull();
      if (item) {
        if (!this.view) {
          // Sidebar never opened yet: the unlock is saved and arrives with init.
          return;
        }
        const cat = this.catalogue.find((c) => c.id === item.catId);
        const catFrameUri = cat
          ? this.getCatFrameUri(cat.id, cat.frameFileNames[1])
          : '';
        let accessoryFrameUri: string | undefined;
        if (item.itemType === 'accessory' && item.accessoryId && cat) {
          const acs = cat.accessories.find((a) => a.id === item.accessoryId);
          if (acs) {
            accessoryFrameUri = this.getAccessoryFrameUri(
              cat.id,
              acs.id,
              acs.frameFileNames[1]
            );
          }
        }
        // The reward message carries the authoritative count, so any pending
        // throttled display update is redundant — cancel it.
        this.cancelTypeCountUpdate();
        this.view?.webview.postMessage({
          type: 'gacha-result',
          item,
          typeCount: this.stateManager.getTypeCount(),
          nextRewardAt: this.stateManager.getNextRewardAt(),
          catFrameUri,
          accessoryFrameUri,
        });
        return;
      }
    }
    this.scheduleTypeCountUpdate();
  }

  /**
   * Post the current type count to the webview at most once per
   * TYPE_COUNT_THROTTLE_MS. The displayed number may lag during a burst but is
   * always corrected when typing pauses (the timer fires) or on a reward.
   */
  private scheduleTypeCountUpdate(): void {
    if (this.typeCountTimer) {
      return;
    }
    this.typeCountTimer = setTimeout(() => {
      this.typeCountTimer = undefined;
      this.view?.webview.postMessage({
        type: 'update-type-count',
        typeCount: this.stateManager.getTypeCount(),
      });
    }, CatViewProvider.TYPE_COUNT_THROTTLE_MS);
  }

  private cancelTypeCountUpdate(): void {
    if (this.typeCountTimer) {
      clearTimeout(this.typeCountTimer);
      this.typeCountTimer = undefined;
    }
  }

  private handleMessage(message: { type: string; [key: string]: unknown }): void {
    switch (message.type) {
      case 'webview-ready':
        this.sendInit();
        break;

      case 'select-cat': {
        const catId = message.catId as string;
        if (this.stateManager.isUnlockedCat(catId)) {
          this.stateManager.setActiveCat(catId);
          this.sendSwitchCat(catId);
        }
        break;
      }

      case 'set-accessory': {
        const catId = message.catId as string;
        const accessoryId = (message.accessoryId as string | null) ?? null;
        if (accessoryId !== null && !this.stateManager.isUnlockedAccessory(catId, accessoryId)) {
          break;
        }
        this.stateManager.setActiveAccessory(catId, accessoryId);
        this.sendSwitchCat(catId);
        break;
      }
    }
  }

  private sendInit(): void {
    // The init message carries the authoritative count; drop any pending
    // throttled display update so it can't arrive stale afterwards.
    this.cancelTypeCountUpdate();
    const state = this.stateManager.getState();
    const activeCat = this.catalogue.find((c) => c.id === state.activeCat);

    this.view?.webview.postMessage({
      type: 'init',
      catalogue: this.catalogue.map((c) => ({
        id: c.id,
        displayName: c.displayName,
        thumbUri: this.getCatFrameUri(c.id, c.frameFileNames[0]),
        accessories: c.accessories.map((a) => ({
          id: a.id,
          displayName: a.displayName,
          thumbUri: this.getAccessoryFrameUri(c.id, a.id, a.frameFileNames[0]),
          thumbSvg: this.readAccessorySvg(c.id, a.id, a.frameFileNames[0]),
        })),
      })),
      state: {
        typeCount: state.typeCount,
        nextRewardAt: state.nextRewardAt,
        unlockedCats: state.unlockedCats,
        unlockedAccessories: state.unlockedAccessories,
        activeCat: state.activeCat,
        activeAccessory: state.activeAccessory,
      },
      rewardInterval: REWARD_INTERVAL,
      frameUris: activeCat
        ? activeCat.frameFileNames.map((f) => this.getCatFrameUri(state.activeCat, f))
        : [],
      accessoryUris: activeCat ? this.buildAccessoryUris(activeCat) : [],
    });
  }

  private sendSwitchCat(catId: string): void {
    const cat = this.catalogue.find((c) => c.id === catId);
    if (!cat) {
      return;
    }

    this.view?.webview.postMessage({
      type: 'switch-cat',
      catId,
      frameUris: cat.frameFileNames.map((f) => this.getCatFrameUri(catId, f)),
      accessoryUris: this.buildAccessoryUris(cat),
      activeAccessory: this.stateManager.getActiveAccessory(catId),
    });
  }

  private buildAccessoryUris(cat: CatAsset): AccessoryFrameUris[] {
    return cat.accessories.map((a) => ({
      id: a.id,
      frameUris: a.frameFileNames.map((f) => this.getAccessoryFrameUri(cat.id, a.id, f)),
    }));
  }

  private getCatFrameUri(catId: string, fileName: string): string {
    return this.view!.webview
      .asWebviewUri(
        vscode.Uri.joinPath(this.extensionUri, 'assets', 'mates', catId, fileName)
      )
      .toString();
  }

  private readAccessorySvg(catId: string, accessoryId: string, fileName: string): string | undefined {
    const filePath = path.join(
      this.extensionUri.fsPath,
      'assets',
      'mates',
      catId,
      'acs',
      accessoryId,
      fileName
    );
    try {
      return fs.readFileSync(filePath, 'utf8');
    } catch {
      return undefined;
    }
  }

  private getAccessoryFrameUri(catId: string, accessoryId: string, fileName: string): string {
    return this.view!.webview
      .asWebviewUri(
        vscode.Uri.joinPath(
          this.extensionUri,
          'assets',
          'mates',
          catId,
          'acs',
          accessoryId,
          fileName
        )
      )
      .toString();
  }

  private getHtmlForWebview(webview: vscode.Webview): string {
    const cssUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'media', 'webview.css')
    );
    const jsUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'media', 'webview.js')
    );
    const nonce = getNonce();
    const cspSource = webview.cspSource;

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy"
    content="default-src 'none'; img-src ${cspSource}; style-src ${cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link href="${cssUri}" rel="stylesheet">
  <title>LilMate</title>
</head>
<body>
  <main id="main">
    <section id="stage" aria-label="Your mate">
      <div class="tag" id="name-tag"><span id="cat-name"></span><i class="caret" aria-hidden="true"></i></div>
      <div class="tag" id="count-tag" title="Total meows">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <ellipse cx="5" cy="11" rx="2.2" ry="2.8"/>
          <ellipse cx="9.5" cy="6" rx="2.2" ry="2.8"/>
          <ellipse cx="14.5" cy="6" rx="2.2" ry="2.8"/>
          <ellipse cx="19" cy="11" rx="2.2" ry="2.8"/>
          <path d="M12 11c-3.4 0-6.1 2.8-6.1 5.8 0 2 1.5 3.4 3.3 3.4 1.1 0 1.7-.4 2.8-.4s1.7.4 2.8.4c1.8 0 3.3-1.4 3.3-3.4 0-3-2.7-5.8-6.1-5.8z"/>
        </svg>
        <span id="type-count">0</span>
      </div>
      <div id="cat-container"><!-- Frames and accessories injected by JS --></div>
      <div id="meow" aria-hidden="true">meow!</div>
      <div id="confetti" aria-hidden="true"></div>
    </section>
    <section id="drawer" class="hidden" aria-label="Collection"></section>
  </main>

  <div id="reward" class="hidden" role="status">
    <div id="reward-art"></div>
    <div id="reward-text">
      <span id="reward-kind"></span>
      <strong id="reward-name"></strong>
    </div>
    <button id="reward-use" type="button"></button>
    <button id="reward-close" type="button" title="Dismiss" aria-label="Dismiss">&times;</button>
  </div>

  <footer id="deck">
    <div id="deck-row">
      <div id="keys" role="progressbar" aria-label="Next surprise" aria-valuemin="0"><!-- Keycaps injected by JS --></div>
      <button id="drawer-btn" type="button" aria-controls="drawer" aria-expanded="false" title="Mates and accessories" aria-label="Mates and accessories">
        <svg class="icon-cat" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 5l4.5 2.5a10 10 0 0 1 7 0L20 5v8c0 4-3.6 7-8 7s-8-3-8-7z"/>
          <path d="M9 12v.5M15 12v.5M10.5 15.5q1.5 1.2 3 0"/>
        </svg>
        <svg class="icon-close" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
      </button>
    </div>
    <div id="hint"></div>
  </footer>

  <script nonce="${nonce}" src="${jsUri}"></script>
</body>
</html>`;
  }
}

function getNonce(): string {
  let text = '';
  const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  for (let i = 0; i < 32; i++) {
    text += possible.charAt(Math.floor(Math.random() * possible.length));
  }
  return text;
}
