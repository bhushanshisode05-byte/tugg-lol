import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { PaymentTestModeBanner } from "./PaymentTestModeBanner";
import { PaymentProviderText, PullOfferText } from "./PaymentProviderText";
import { lazy, Suspense } from "react";
import { ClientOnly } from "@tanstack/react-router";
import { Menu } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetTrigger, SheetContent, SheetTitle, SheetClose } from "@/components/ui/sheet";
const SupportChat = lazy(() => import("./SupportChat").then((m) => ({ default: m.SupportChat })));

export function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col">
      <PaymentTestModeBanner />
      <header className="sticky top-0 z-30 border-b border-border bg-background/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
          <Link to="/" className="font-display text-2xl font-extrabold tracking-tight">
            tugg<span className="text-primary">.</span>
          </Link>
          <nav className="flex items-center gap-4 text-sm font-semibold">
            <Link to="/leaderboards" className="text-muted-foreground hover:text-foreground">
              Leaders
            </Link>
            <Link
              to="/hall-of-fame"
              className="hidden text-muted-foreground hover:text-foreground sm:inline"
            >
              Hall of Fame
            </Link>
            <Link to="/recap" className="hidden text-muted-foreground hover:text-foreground lg:inline">
              Recap
            </Link>
            <Link
              to="/stats"
              className="hidden text-muted-foreground hover:text-foreground md:inline"
            >
              Stats
            </Link>
            <Link
              to="/rules"
              className="hidden text-muted-foreground hover:text-foreground sm:inline"
            >
              Rules
            </Link>
            <Link
              to="/create"
              className="rounded-full bg-primary px-4 py-2 text-primary-foreground shadow-pop transition-transform hover:-translate-y-0.5"
            >
              + Create
            </Link>
            <Sheet>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon" className="sm:hidden" aria-label="Open menu">
                  <Menu aria-hidden="true" />
                </Button>
              </SheetTrigger>
              <SheetContent aria-describedby={undefined} className="sm:hidden">
                <SheetTitle className="sr-only">tugg.</SheetTitle>
                <nav className="flex flex-col gap-4 pt-8 text-sm font-semibold">
                  <SheetClose asChild>
                    <Link to="/leaderboards" className="py-2 text-muted-foreground hover:text-foreground">Leaders</Link>
                  </SheetClose>
                  <SheetClose asChild>
                    <Link to="/hall-of-fame" className="py-2 text-muted-foreground hover:text-foreground">Hall of Fame</Link>
                  </SheetClose>
                  <SheetClose asChild>
                    <Link to="/recap" className="py-2 text-muted-foreground hover:text-foreground">Recap</Link>
                  </SheetClose>
                  <SheetClose asChild>
                    <Link to="/stats" className="py-2 text-muted-foreground hover:text-foreground">Stats</Link>
                  </SheetClose>
                  <SheetClose asChild>
                    <Link to="/rules" className="py-2 text-muted-foreground hover:text-foreground">Rules</Link>
                  </SheetClose>
                  <SheetClose asChild>
                    <Link to="/create" className="py-2 text-muted-foreground hover:text-foreground">+ Create</Link>
                  </SheetClose>
                </nav>
              </SheetContent>
            </Sheet>
          </nav>
        </div>
      </header>
      <main className="flex-1">{children}</main>
      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-8 text-sm text-muted-foreground sm:flex-row sm:justify-between">
          <p>
            <PullOfferText/> No credits, stored balance, prizes or payouts. Non-refundable except where required by law. <PaymentProviderText/> Rejected matchups are refunded automatically.
          </p>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            <Link to="/rules" className="hover:text-foreground">
              Rules & refunds
            </Link>
            <Link to="/stats" className="hover:text-foreground">
              Stats
            </Link>
            <Link to="/leaderboards" className="hover:text-foreground">
              Leaderboards
            </Link>
            <Link to="/hall-of-fame" className="hover:text-foreground">
              Hall of Fame
            </Link>
            <Link to="/recap" className="hover:text-foreground">
              Yesterday on Tugg
            </Link>
            <Link to="/how-it-works" className="hover:text-foreground">
              How it works
            </Link>
            <Link to="/faq" className="hover:text-foreground">
              FAQ
            </Link>
            <Link to="/terms" className="hover:text-foreground">
              Terms
            </Link>
            <Link to="/privacy" className="hover:text-foreground">
              Privacy
            </Link>
            <Link to="/refund-policy" className="hover:text-foreground">
              Refund Policy
            </Link>
            <Link to="/contact" className="hover:text-foreground">
              Contact
            </Link>
            <Link to="/about-legal" className="hover:text-foreground">
              About / Legal
            </Link>
          </div>
        </div>
      </footer>
      <ClientOnly>
        <Suspense fallback={null}>
          <SupportChat />
        </Suspense>
      </ClientOnly>
    </div>
  );
}
