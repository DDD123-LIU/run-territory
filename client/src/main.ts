// 入口：初始化界面，按顺序决定第一页（适龄提示 → 新手引导 → 登录）。
import { ensureLogin, TtLoginError, withAuthRetry } from "./auth";
import { setConsentGranted } from "./location";
import { ApiError, NetError, request } from "./net";
import {
  clearScreen,
  drawButton,
  drawText,
  getCurrentScene,
  getHeight,
  getWidth,
  initUI,
  pointInRect,
  showScene,
  type Rect,
  type Scene,
} from "./ui";
import { AgeScene } from "./scenes/age";
import { ConsentScene } from "./scenes/consent";
import { MapScene } from "./scenes/map";
import { OnboardingScene } from "./scenes/onboarding";
import { RunScene, type RunView } from "./scenes/run";

// 登录进行中 / 登录失败：无独立页面，由入口直接渲染。
class LoginScreen implements Scene {
  private loading = true;
  private message = "";
  private retryBtn: Rect = { x: 0, y: 0, w: 0, h: 0 };

  setLoading(): void {
    this.loading = true;
    this.message = "";
  }

  setError(message: string): void {
    this.loading = false;
    this.message = message;
  }

  render(): void {
    clearScreen();
    const w = getWidth();
    const h = getHeight();
    if (this.loading) {
      drawText("正在登录…", w / 2, h / 2, 18, "#333333");
    } else {
      drawText(this.message, w / 2, h * 0.42, 16, "#666666");
      this.retryBtn = drawButton(w / 2 - 90, h * 0.55, 180, 48, "重试", true);
    }
  }

  onTap(x: number, y: number): void {
    if (!this.loading && pointInRect(x, y, this.retryBtn)) {
      void startAppFlow();
    }
  }
}

const loginScreen = new LoginScreen();

interface CurrentResponse {
  run: RunView | null;
}

// 登录 → 同意 → 就绪：登录返回 consented=true 时跳过定位说明。
export async function startAppFlow(): Promise<void> {
  loginScreen.setLoading();
  showScene(loginScreen);
  try {
    const { consented } = await ensureLogin();
    setConsentGranted(consented);
    if (consented) {
      await enterApp();
    } else {
      showScene(new ConsentScene());
    }
  } catch (error) {
    loginScreen.setError(loginErrorMessage(error));
    showScene(loginScreen);
  }
}

// 登录并已同意后：有进行中的一局就恢复，否则进地图页。
async function enterApp(): Promise<void> {
  try {
    const data = await withAuthRetry(() =>
      request<CurrentResponse>("/v1/runs/current", undefined, "GET"),
    );
    if (data.run !== null) {
      showScene(new RunScene(data.run, [], () => showScene(new MapScene())));
    } else {
      showScene(new MapScene());
    }
  } catch {
    showScene(new MapScene());
  }
}

function loginErrorMessage(error: unknown): string {
  if (error instanceof TtLoginError) return error.message;
  if (error instanceof NetError) return error.message;
  if (error instanceof ApiError) return error.message;
  return "登录失败，请重试";
}

initUI();

tt.onShow(() => {
  const scene = getCurrentScene();
  if (scene instanceof RunScene) {
    void scene.refreshFromServer();
  } else if (scene instanceof MapScene) {
    scene.refresh();
  }
});

// 决定第一页。
if (!tt.getStorageSync("ageShown")) {
  showScene(new AgeScene(() => showScene(new OnboardingScene(() => void startAppFlow()))));
} else if (!tt.getStorageSync("onboardingShown")) {
  showScene(new OnboardingScene(() => void startAppFlow()));
} else {
  void startAppFlow();
}
