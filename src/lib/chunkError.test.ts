import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { isChunkLoadError, handleChunkError, reloadAfterUserClick, installGlobalChunkErrorHandler, CHUNK_RETRY_COOLDOWN_MS, CHUNK_RETRY_KEY } from "./chunkError";

const mockLocationReload = () => {
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { reload: vi.fn(), href: "" },
  });
};

describe("chunkError", () => {
  beforeEach(() => {
    sessionStorage.removeItem(CHUNK_RETRY_KEY);
    vi.restoreAllMocks();
    mockLocationReload();
  });

  afterEach(() => {
    sessionStorage.removeItem(CHUNK_RETRY_KEY);
  });

  it("detecciona erros de import dinâmico do Vite", () => {
    expect(isChunkLoadError(new Error("Failed to fetch dynamically imported module: https://.../Explore-DPU0LPCD.js"))).toBe(true);
    expect(isChunkLoadError(new Error("Importing a module script failed"))).toBe(true);
    expect(isChunkLoadError("error loading dynamically imported module")).toBe(true);
    expect(isChunkLoadError(new Error("Loading chunk 12 failed"))).toBe(true);
  });

  it("não deteta erros normais", () => {
    expect(isChunkLoadError(new Error("Cannot read properties of undefined"))).toBe(false);
    expect(isChunkLoadError(new Error("user is not defined"))).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
  });

  it("guarda a tentativa e ignora novos erros e notificações duplicadas", () => {
    const reload = vi.mocked(window.location.reload);
    expect(handleChunkError()).toBe(true);
    expect(Number(sessionStorage.getItem(CHUNK_RETRY_KEY))).toBeGreaterThan(1);
    const dispose=installGlobalChunkErrorHandler();
    try {
      window.dispatchEvent(new ErrorEvent("error",{message:"Loading chunk 55 failed"}));
      expect(handleChunkError()).toBe(false);
      expect(handleChunkError()).toBe(false);
      expect(reload).toHaveBeenCalledTimes(1);
      expect(sessionStorage.getItem(CHUNK_RETRY_KEY)).not.toBeNull();
    } finally { dispose(); }
  });

  it("volta a permitir uma tentativa depois do intervalo", () => {
    const now = Date.now();
    vi.spyOn(Date,"now").mockReturnValue(now);
    expect(handleChunkError()).toBe(true);
    vi.mocked(Date.now).mockReturnValue(now+CHUNK_RETRY_COOLDOWN_MS);
    expect(handleChunkError()).toBe(true);
    expect(window.location.reload).toHaveBeenCalledTimes(2);
  });

  it("sem acesso à sessão não recarrega automaticamente, mas o botão funciona", () => {
    vi.spyOn(Storage.prototype,"setItem").mockImplementation(()=>{ throw new Error("disabled"); });
    expect(handleChunkError()).toBe(false);
    expect(window.location.reload).not.toHaveBeenCalled();
    reloadAfterUserClick();
    expect(window.location.reload).toHaveBeenCalledTimes(1);
  });

  it("o botão recarrega uma vez sem abrir outra tentativa automática", () => {
    reloadAfterUserClick();
    expect(handleChunkError()).toBe(false);
    expect(window.location.reload).toHaveBeenCalledTimes(1);
  });

  it("respeita a tentativa feita na versão antiga", () => {
    sessionStorage.setItem(CHUNK_RETRY_KEY,"1");
    expect(handleChunkError()).toBe(false);
    expect(window.location.reload).not.toHaveBeenCalled();
  });
});
