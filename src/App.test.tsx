import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { SearchOutput } from "./search/searchEngine";

vi.mock("./pdf/pdfjs", () => ({
  loadPdfMetadata: vi.fn(),
  cachePdfDoc: vi.fn(),
  getCachedPdfDoc: vi.fn(),
  evictUnusedPdfDocs: vi.fn(),
  startRenderPdfPage: vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() })),
}));

vi.mock("./pdf/liteparseClient", () => ({
  parseDocumentInWorker: vi.fn(() => new Promise(() => {})),
  extractPageImagesInWorker: vi.fn(() => Promise.resolve([])),
  checkPdfComplexity: vi.fn(() => Promise.resolve([])),
  terminateLiteParseWorker: vi.fn(),
}));

import App from "./App";
import { SearchBar } from "./components/SearchBar";

describe("App smoke test", () => {
  it("renders calm empty drop zone with privacy line and no clutter", () => {
    render(<App />);
    expect(screen.getByText(/Drop PDFs or images here/i)).toBeTruthy();
    expect(
      screen.getByText(/Everything stays in your browser\. No uploads, no accounts, works offline\./i)
    ).toBeTruthy();
    expect(screen.queryByRole("toolbar", { name: /Selected pages actions/i })).toBeNull();
  });

  it("opens and closes Privacy & Licenses modal listing minisearch", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /Privacy & licenses/i }));
    expect(screen.getByText(/Privacy, Licenses & Local Models/i)).toBeTruthy();
    expect(screen.getByText(/Local AI runtime:/i)).toBeTruthy();
    expect(screen.getByText(/minisearch/i)).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]);
    expect(screen.queryByText(/Privacy, Licenses & Local Models/i)).toBeNull();
  });
});

describe("SearchBar component", () => {
  it("shows hit counts, fuzzy label, scan notice, and triggers Select matching pages", () => {
    const onSelect = vi.fn();
    const onJump = vi.fn();
    const onMakeSearchable = vi.fn();
    const output: SearchOutput = {
      query: "invocie",
      isPhrase: false,
      hitsByPageId: new Map(),
      orderedHits: [
        {
          pageId: "p1",
          groupId: "g1",
          groupName: "Invoices",
          pageNumberInGroup: 2,
          matchCount: 3,
          matchType: "fuzzy",
          snippet: "Invoice #402 due net 30",
          highlightRects: [],
        },
      ],
      totalMatches: 3,
      unsearchedScanCount: 2,
    };

    render(
      <SearchBar
        query="invocie"
        isIndexing={false}
        output={output}
        ocrProgress={null}
        onChangeQuery={vi.fn()}
        onSelectMatchingPages={onSelect}
        onJumpToHit={onJump}
        onMakeSearchable={onMakeSearchable}
        onCancelOcr={vi.fn()}
      />
    );

    expect(screen.getByText(/3 matches · 1 page/i)).toBeTruthy();
    expect(screen.getByText("fuzzy")).toBeTruthy();
    expect(screen.getByText(/2 scanned pages weren't searched/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Make searchable/i }));
    expect(onMakeSearchable).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Select matching pages/i }));
    expect(onSelect).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText(/Invoice #402 due net 30/i));
    expect(onJump).toHaveBeenCalledWith("p1");
  });
});

import { ViewErrorBoundary } from "./components/ViewErrorBoundary";
import { getMlRuntimeInfo } from "./ml/mlClient";

describe("ViewErrorBoundary", () => {
  it("catches lazy view errors, shows recovery actions, and resets on Retry", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const onClose = vi.fn();
    let shouldThrow = true;

    function FlakyChild() {
      if (shouldThrow) throw new Error("Failed to fetch dynamically imported module");
      return <div>Loaded OK</div>;
    }

    render(
      <ViewErrorBoundary label="Page Studio" onClose={onClose}>
        <FlakyChild />
      </ViewErrorBoundary>
    );

    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByText(/Couldn't open Page Studio/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);

    shouldThrow = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(screen.getByText("Loaded OK")).toBeTruthy();
    spy.mockRestore();
  });
});

describe("getMlRuntimeInfo", () => {
  it("reports single-threaded without crossOriginIsolated and caps multi-threaded at 4", () => {
    const prevIso = Object.getOwnPropertyDescriptor(globalThis, "crossOriginIsolated");
    const prevCores = Object.getOwnPropertyDescriptor(navigator, "hardwareConcurrency");

    try {
      Object.defineProperty(globalThis, "crossOriginIsolated", {
        value: false,
        configurable: true,
      });
      Object.defineProperty(navigator, "hardwareConcurrency", {
        value: 8,
        configurable: true,
      });
      expect(getMlRuntimeInfo()).toEqual({
        crossOriginIsolated: false,
        threads: 1,
        label: "Single-threaded WASM",
      });

      Object.defineProperty(globalThis, "crossOriginIsolated", {
        value: true,
        configurable: true,
      });
      expect(getMlRuntimeInfo()).toEqual({
        crossOriginIsolated: true,
        threads: 4,
        label: "Multi-threaded WASM (4 threads)",
      });
    } finally {
      if (prevIso) Object.defineProperty(globalThis, "crossOriginIsolated", prevIso);
      if (prevCores) Object.defineProperty(navigator, "hardwareConcurrency", prevCores);
    }
  });

  it("does not hijack Space when a button has focus", () => {
    render(<App />);
    const privacyBtn = screen.getByRole("button", { name: /Privacy & licenses/i });
    privacyBtn.focus();
    const spaceEvent = new KeyboardEvent("keydown", {
      key: " ",
      bubbles: true,
      cancelable: true,
    });
    privacyBtn.dispatchEvent(spaceEvent);
    expect(spaceEvent.defaultPrevented).toBe(false);
  });
});
