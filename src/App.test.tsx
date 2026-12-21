import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("./pdf/pdfjs", () => ({
  loadPdfMetadata: vi.fn(),
  cachePdfDoc: vi.fn(),
  getCachedPdfDoc: vi.fn(),
  evictUnusedPdfDocs: vi.fn(),
  startRenderPdfPage: vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() })),
}));

import App from "./App";

describe("App smoke test", () => {
  it("renders calm empty drop zone with privacy line and no clutter", () => {
    render(<App />);
    expect(screen.getByText(/Drop PDFs or images here/i)).toBeTruthy();
    expect(
      screen.getByText(/Everything stays in your browser\. No uploads, no accounts, works offline\./i)
    ).toBeTruthy();
    expect(screen.queryByRole("toolbar", { name: /Selected pages actions/i })).toBeNull();
  });

  it("opens and closes Privacy & Licenses modal", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /Privacy & licenses/i }));
    expect(screen.getByText(/Privacy & Open-Source Licenses/i)).toBeTruthy();
    expect(screen.getByText(/pdfjs-dist/i)).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]);
    expect(screen.queryByText(/Privacy & Open-Source Licenses/i)).toBeNull();
  });
});
