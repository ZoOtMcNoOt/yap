import { useEffect, useState, type ElementType } from "react";
import { SquaresFour as Grid2X2 } from "@phosphor-icons/react/SquaresFour";
import { Question as HelpCircle } from "@phosphor-icons/react/Question";
import { Microphone as Mic } from "@phosphor-icons/react/Microphone";
import { GearSix as Settings2 } from "@phosphor-icons/react/GearSix";
import { Sparkle as Sparkles } from "@phosphor-icons/react/Sparkle";
import { Books } from "@phosphor-icons/react/Books";

import { AppIcon } from "@/components/app/app-icon";
import { SidebarSimple } from "@phosphor-icons/react/SidebarSimple";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { RailAction } from "@/lib/workspace";

type Destination = { action: RailAction; icon: ElementType; label: string };

type NavigationProps = {
  active: RailAction;
  onAction: (action: RailAction) => void;
};

const mainNav: Destination[] = [
  { action: "home", icon: Grid2X2, label: "Home" },
  { action: "transcribe", icon: Mic, label: "Transcribe" },
  { action: "correct", icon: Sparkles, label: "Correct" },
  { action: "knowledge", icon: Books, label: "Knowledge" },
];

const footerNav: Destination[] = [
  { action: "details", icon: Settings2, label: "Settings" },
  { action: "help", icon: HelpCircle, label: "Help" },
];

const compactViewport = "(max-width: 48rem)";

function DestinationMenu({
  destinations,
  active,
  collapsed,
  onAction,
}: NavigationProps & { destinations: Destination[]; collapsed: boolean }) {
  return (
    <ul className="grid gap-1">
      {destinations.map(({ action, icon: Icon, label }) => {
        const selected = active === action;
        const isDialog = action === "details" || action === "help";
        return (
          <li key={action}>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  aria-current={!isDialog && selected ? "page" : undefined}
                  aria-expanded={isDialog ? selected : undefined}
                  aria-haspopup={isDialog ? "dialog" : undefined}
                  className="workspace-nav-button"
                  data-active={selected}
                  onClick={() => onAction(action)}
                  type="button"
                >
                  <Icon aria-hidden="true" className="size-[18px] shrink-0" weight={selected ? "fill" : "regular"} />
                  <span className={collapsed ? "sr-only" : undefined}>{label}</span>
                </button>
              </TooltipTrigger>
              <TooltipContent hidden={!collapsed} side="right">{label}</TooltipContent>
            </Tooltip>
          </li>
        );
      })}
    </ul>
  );
}

export function AppSidebar(props: NavigationProps) {
  const [collapsed, setCollapsed] = useState(() => window.matchMedia(compactViewport).matches);
  useEffect(() => {
    const viewport = window.matchMedia(compactViewport);
    function onResize(event: MediaQueryListEvent) {
      if (event.matches) setCollapsed(true);
    }
    function onShortcut(event: KeyboardEvent) {
      if (event.key === "b" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        setCollapsed(current => !current);
      }
    }
    viewport.addEventListener("change", onResize);
    window.addEventListener("keydown", onShortcut);
    return () => {
      viewport.removeEventListener("change", onResize);
      window.removeEventListener("keydown", onShortcut);
    };
  }, []);

  return (
    <aside
      aria-label="Sidebar"
      className="workspace-sidebar group flex w-48 shrink-0 flex-col bg-sidebar text-sidebar-foreground data-[collapsed=true]:w-12"
      data-collapsed={collapsed}
    >
      <div className="flex h-20 shrink-0 items-center justify-between px-4 group-data-[collapsed=true]:justify-center group-data-[collapsed=true]:px-1">
        <div className="flex items-center gap-2 group-data-[collapsed=true]:hidden">
          <AppIcon className="size-8" />
          <span className="text-xl font-semibold tracking-tight">Yap</span>
        </div>
        <Button
          aria-expanded={!collapsed}
          aria-keyshortcuts="Control+B Meta+B"
          aria-label="Toggle sidebar"
          className="text-muted-foreground"
          onClick={() => setCollapsed(current => !current)}
          size="icon-sm"
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          type="button"
          variant="ghost"
        >
          <SidebarSimple aria-hidden="true" />
        </Button>
      </div>
      <nav aria-label="Workspaces" className="min-h-0 flex-1 overflow-y-auto px-2 py-1 group-data-[collapsed=true]:px-1.5">
        <DestinationMenu destinations={mainNav} collapsed={collapsed} {...props} />
      </nav>
      <nav aria-label="Settings and help" className="mx-2 border-t border-sidebar-border py-3 group-data-[collapsed=true]:mx-1.5">
        <DestinationMenu destinations={footerNav} collapsed={collapsed} {...props} />
      </nav>
    </aside>
  );
}
