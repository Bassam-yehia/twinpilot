/// <reference types="vite/client" />
import type { TwinPilotAPI } from '../shared/types';

declare global {
  interface Window {
    twinpilot?: TwinPilotAPI;
  }
}

export {};
