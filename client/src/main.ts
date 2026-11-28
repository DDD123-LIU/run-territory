// 入口：初始化界面，按顺序决定第一页（适龄提示 → 新手引导 → 登录）。
// 带邀请码时，先只过适龄提示，新手引导与定位同意推迟到离开房间页、进入地图时再走。
import { ensureLogin, TtLoginError, withAuthRetry } from "./auth";
import { capturePendingInvite, hasPendingInvite, takePendingInvite } from "./invite";
import { isConsentGranted, setConsentGranted } from "./location";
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
import { RoomScene } from "./scenes/room";
import { RoomsScene } from "./scenes/rooms";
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

interface JoinResponse {
  roomId: number;
}

// 登录 → 同意 → 就绪：登录返回 consented=true 时跳过定位说明。
export async function startAppFlow(): Promise<void> {
  loginScreen.setLoading();
  showScene(loginScreen);
  try {
    const { consented } = await ensureLogin();
    setConsentGranted(consented);
    const invite = takePendingInvite();
    if (invite !== null) {
      await joinAndOpen(invite, consented);
    } else if (consented) {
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

// 持邀请码登录成功后加入房间；失败则退回正常启动流程。
async function joinAndOpen(code: string, consented: boolean): Promise<void> {
  try {
    const data = await withAuthRetry(() =>
      request<JoinResponse>("/v1/rooms/join", { code }),
    );
    showScene(new RoomScene(data.roomId, continueNormalFlow(consented)));
  } catch (error) {
    tt.showToast({
      title: error instanceof Error ? error.message : "加入失败，请稍后再试",
      icon: "none",
    });
    continueNormalFlow(consented)();
  }
}

// 在跑一局时收到邀请码：后台加入，不切换页面。
async function joinInBackground(code: string): Promise<void> {
  try {
    await withAuthRetry(() => request<JoinResponse>("/v1/rooms/join", { code }));
    tt.showToast({ title: "已加入房间", icon: "none" });
  } catch (error) {
    tt.showToast({
      title: error instanceof Error ? error.message : "加入失败，请稍后再试",
      icon: "none",
    });
  }
}

// 离开房间页后继续正常流程：不跳过任何已有合规页面，只是推迟。
function continueNormalFlow(consented: boolean): () => void {
  return () => {
    if (!tt.getStorageSync("onboardingShown")) {
      showScene(
        new OnboardingScene(() => {
          if (consented) {
            void enterApp();
          } else {
            showScene(new ConsentScene());
          }
        }),
      );
    } else if (consented) {
      void enterApp();
    } else {
      showScene(new ConsentScene());
    }
  };
}

function loginErrorMessage(error: unknown): string {
  if (error instanceof TtLoginError) return error.message;
  if (error instanceof NetError) return error.message;
  if (error instanceof ApiError) return error.message;
  return "登录失败，请重试";
}

initUI();

tt.onShow((res) => {
  capturePendingInvite(res?.query);
  const scene = getCurrentScene();
  if (scene instanceof RunScene) {
    void scene.refreshFromServer();
    const code = takePendingInvite();
    if (code !== null) {
      void joinInBackground(code);
    }
  } else if (
    scene === null ||
    scene === loginScreen ||
    scene instanceof AgeScene ||
    scene instanceof OnboardingScene ||
    scene instanceof ConsentScene
  ) {
    // 码留着，由启动/登录流程处理。
  } else {
    const code = takePendingInvite();
    if (code !== null) {
      void joinAndOpen(code, isConsentGranted());
    } else if (scene instanceof MapScene) {
      scene.refresh();
    } else if (scene instanceof RoomScene) {
      scene.refresh();
    } else if (scene instanceof RoomsScene) {
      scene.refresh();
    }
  }
});

// 启动时先读邀请码，再决定第一页。
capturePendingInvite(tt.getLaunchOptionsSync().query);

if (!tt.getStorageSync("ageShown")) {
  showScene(
    new AgeScene(() => {
      if (hasPendingInvite()) {
        void startAppFlow();
      } else {
        showScene(new OnboardingScene(() => void startAppFlow()));
      }
    }),
  );
} else if (!tt.getStorageSync("onboardingShown")) {
  if (hasPendingInvite()) {
    void startAppFlow();
  } else {
    showScene(new OnboardingScene(() => void startAppFlow()));
  }
} else {
  void startAppFlow();
}
