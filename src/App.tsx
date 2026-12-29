import { createPortal } from 'react-dom';
import { CamouflageView } from './components/CamouflageView';
import { CompanionMobileView } from './components/CompanionMobileView';
import { ControlDrawer } from './components/ControlDrawer';
import { DesktopLandingBackdrop, FallbackMiniHudDrawer, PipActiveBanner } from './components/DesktopShellExtras';
import { DynamicIslandHUD } from './components/DynamicIslandHUD';
import { ErrorBoundary } from './components/ErrorBoundary';
import { platformBridge, useCopilotController } from './core';

export default function App() {
  const params = new URLSearchParams(window.location.search);
  const companionRoom = params.get('companion');
  const hudPopupRoom = params.get('hud') === '1' ? params.get('room') : null;
  const token = params.get('token') || '';

  return (
    <ErrorBoundary>
      {companionRoom ? (
        <CompanionMobileView roomCode={companionRoom} roomToken={token} mode="phone" />
      ) : hudPopupRoom ? (
        <CompanionMobileView roomCode={hudPopupRoom} roomToken={token} mode="mini-hud" />
      ) : (
        <CopilotShell />
      )}
    </ErrorBoundary>
  );
}

function CopilotShell() {
  const c = useCopilotController();
  if (c.isCamouflaged) return <CamouflageView onRestore={() => c.setIsCamouflaged(false)} />;
  const hud = <DynamicIslandHUD {...c.hudProps} />;

  return (
    <div
      onMouseMove={(e) => {
        if (c.isElectron && e.target === e.currentTarget) {
          platformBridge.setIgnoreMouseEvents(true, { forward: true });
        }
      }}
      className={`min-h-screen w-full ${c.isElectron ? 'bg-transparent' : 'bg-[#07090D]'}`}
    >
      <DesktopLandingBackdrop isElectron={c.isElectron} onOpenDrawerTab={c.openDrawerAt} />
      {c.pipMountNode ? (
        <>
          {createPortal(hud, c.pipMountNode)}
          <PipActiveBanner onDock={c.closePipOverlay} />
        </>
      ) : (
        hud
      )}
      {c.drawerOpen && <ControlDrawer {...c.drawerProps} />}
      {c.floatingHudOpen && <FallbackMiniHudDrawer {...c.fallbackProps} />}
    </div>
  );
}
