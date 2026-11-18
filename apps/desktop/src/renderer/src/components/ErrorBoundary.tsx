import { Component, type ErrorInfo, type ReactNode } from "react";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/** Prevents uncaught renderer exceptions from leaving a silent dark window. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("[SapBot Renderer] Uncaught error:", error, info.componentStack);
  }

  override render(): ReactNode {
    if (!this.state.error) {
      return this.props.children;
    }

    const isLight =
      typeof document !== "undefined" &&
      (document.documentElement.dataset.theme === "light" ||
        document.querySelector('[data-theme="light"]') !== null);

    let isId = true;
    try {
      const savedLang = typeof localStorage !== "undefined" ? localStorage.getItem("sapbot.language") : null;
      if (savedLang === "en" || savedLang === "id") {
        isId = savedLang === "id";
      } else if (typeof navigator !== "undefined" && navigator.language) {
        isId = navigator.language.toLowerCase().startsWith("id");
      }
    } catch {
      // Ignore storage access failure in restricted webviews.
    }

    return (
      <div
        className={`flex h-screen w-screen flex-col items-center justify-center p-8 ${
          isLight ? "bg-[#F5F6F8] text-[#0F1013]" : "bg-[#08090A] text-[#F4F4F5]"
        }`}
      >
        <div
          className={`w-full max-w-lg rounded-2xl border p-6 shadow-2xl ${
            isLight ? "border-[#E2E4E9] bg-[#FFFFFF]" : "border-[#1F2025] bg-[#0E0F12]"
          }`}
        >
          <h1 className="text-base font-semibold text-[#FF5468]">
            {isId ? "Terjadi kesalahan tampilan SapBot" : "SapBot encountered a UI error"}
          </h1>
          <p
            className={`mt-2 rounded-lg border p-3 font-mono text-xs ${
              isLight
                ? "border-[#E2E4E9] bg-[#F5F6F8] text-[#6B6D76]"
                : "border-[#24252B] bg-[#141518] text-[#93959D]"
            }`}
          >
            {this.state.error.message ||
              (isId ? "Kesalahan renderer tidak diketahui" : "Unknown renderer error")}
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className={`mt-4 rounded-full px-4 py-2 text-xs font-semibold transition ${
              isLight
                ? "bg-[#111216] text-[#FFFFFF] hover:bg-[#20222A]"
                : "bg-[#F4F5F7] text-[#090A0C] hover:bg-white"
            }`}
          >
            {isId ? "Muat Ulang SapBot" : "Reload SapBot"}
          </button>
        </div>
      </div>
    );
  }
}
