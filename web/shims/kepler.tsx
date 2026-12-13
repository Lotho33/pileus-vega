// @amazon-devices/react-native-kepler on the web build: the three pieces the
// app uses. Focus behaviour lives in web/spatial.ts, keys in web/remote.ts.
import React, {forwardRef, useEffect, useMemo, useRef} from 'react';
import {View, ViewProps} from 'react-native';
import {addBackHandler, addTVEventListener, exitApp, TVEvent} from '../remote';

export type HWEvent = TVEvent;

export function useTVEventHandler(handler: (evt: TVEvent) => void): void {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => addTVEventListener(e => ref.current(e)), []);
}

interface Sub {
  remove(): void;
}

export interface KeplerBackHandler {
  addEventListener(name: 'hardwareBackPress', fn: () => boolean | null | undefined): Sub;
  exitApp(): void;
}

const backApi: KeplerBackHandler = {
  addEventListener(_name, fn) {
    return {remove: addBackHandler(fn)};
  },
  exitApp,
};

export function useKeplerBackHandler(): KeplerBackHandler {
  return useMemo(() => backApi, []);
}

export interface TVFocusGuideViewProps extends ViewProps {
  autoFocus?: boolean;
  trapFocusUp?: boolean;
  trapFocusDown?: boolean;
  trapFocusLeft?: boolean;
  trapFocusRight?: boolean;
  destinations?: unknown[];
}

/** Marks its box for web/spatial.ts (data-trap-*, data-autofocus). */
export const TVFocusGuideView = forwardRef<View, TVFocusGuideViewProps>(function TVFocusGuideView(
  {autoFocus, trapFocusUp, trapFocusDown, trapFocusLeft, trapFocusRight, destinations: _d, ...rest},
  ref,
) {
  const dataSet: Record<string, string> = {};
  if (autoFocus) {
    dataSet.autofocus = '1';
  }
  if (trapFocusUp) {
    dataSet.trapUp = '1';
  }
  if (trapFocusDown) {
    dataSet.trapDown = '1';
  }
  if (trapFocusLeft) {
    dataSet.trapLeft = '1';
  }
  if (trapFocusRight) {
    dataSet.trapRight = '1';
  }
  return <View ref={ref} {...rest} {...({dataSet} as any)} />;
});

// Types the app imports (type-only on Vega; values here so a stray value
// import doesn't break the bundle).
export type IComponentInstance = unknown;

/** Only getComponentInstance() is used (the system media session, absent here). */
export function useKeplerAppStateManager() {
  return useMemo(() => ({getComponentInstance: () => null}), []);
}
