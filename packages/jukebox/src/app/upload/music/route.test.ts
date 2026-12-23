import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

interface StreamingRequestInit extends RequestInit {
  duplex: "half";
}

describe("music upload streaming route", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("streams the multipart body and authentication headers to the API", async () => {
    vi.stubEnv("API_INTERNAL_URL", undefined);
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("music"));
        controller.close();
      },
    });
    const requestInit: StreamingRequestInit = {
      method: "POST",
      headers: {
        "content-type": "multipart/form-data; boundary=test",
        "content-length": "5",
        cookie: "lyricova.session_token=session",
        origin: "https://jukebox.example",
        "sec-fetch-site": "same-origin",
      },
      body,
      duplex: "half",
    };
    const request = new Request(
      "https://jukebox.example/upload/music",
      requestInit,
    );
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json({ id: 42 }, { status: 201 }));

    const response = await POST(request);

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({ id: 42 });
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url.toString()).toBe("http://localhost:8083/api/files/upload");
    expect(init?.body).toBe(body);
    expect(init?.signal).toBe(request.signal);
    expect(init?.redirect).toBe("manual");
    expect(new Headers(init?.headers).get("cookie")).toContain(
      "lyricova.session_token",
    );
    expect(new Headers(init?.headers).get("origin")).toBe(
      "https://jukebox.example",
    );
  });

  it("returns a safe gateway error when the API is unavailable", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const request = new Request("https://jukebox.example/upload/music", {
      method: "POST",
    });
    vi.spyOn(globalThis, "fetch").mockRejectedValue(
      new Error("connection refused"),
    );

    const response = await POST(request);

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toEqual({
      message: "Music upload service is unavailable.",
    });
  });
});
