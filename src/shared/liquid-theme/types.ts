import type { MouseEvent, ReactNode } from "react";

export type LiquidThemeMode = "light" | "dark";
export type LiquidDirection = "to-dark" | "to-light";
export type LiquidRevealStage = "pouring" | "impact" | "rising" | "completing";

export interface LiquidOrigin { x: number; y: number; width: number; height: number }

export interface LiquidSoundAdapter {
  start(direction: LiquidDirection, volume: number): void;
  onProgress(progress: number, stage: LiquidRevealStage, direction: LiquidDirection): void;
  complete(direction: LiquidDirection): void;
  abort(): void;
  setVolume?(volume: number): void;
  preview?(direction: LiquidDirection, volume: number): void;
  playReducedCue?(direction: LiquidDirection, volume: number): void;
  dispose(): void;
}

export interface LiquidThemeContextValue {
  theme: LiquidThemeMode;
  isTransitioning: boolean;
  isRevealLayer: boolean;
  direction: LiquidDirection;
  soundEnabled: boolean;
  soundVolume: number;
  toggleTheme: (trigger?: MouseEvent<HTMLElement> | HTMLElement | null) => void;
  setThemeAnimated: (next: LiquidThemeMode, trigger?: MouseEvent<HTMLElement> | HTMLElement | null) => void;
  setSoundEnabled: (enabled: boolean) => void;
  setSoundVolume: (volume: number) => void;
  previewSound: (direction?: LiquidDirection) => void;
}

export interface LiquidThemeStageProps {
  theme: LiquidThemeMode;
  onThemeChange: (next: LiquidThemeMode) => void;
  durationMs?: number;
  soundAdapter?: LiquidSoundAdapter | null;
  soundEnabled?: boolean;
  onSoundEnabledChange?: (enabled: boolean) => void;
  soundVolume?: number;
  onSoundVolumeChange?: (volume: number) => void;
  soundPersistKey?: string;
  layoutMode?: "document" | "fixed-app";
  layerClassName?: string;
  children: (ctx: LiquidThemeContextValue) => ReactNode;
}
