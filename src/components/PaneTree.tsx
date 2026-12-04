import { useEffect, useRef, useState } from 'react';
import { Group, Panel, Separator, useGroupRef } from 'react-resizable-panels';
import type { LayoutNode } from '../../shared/layout.js';
import { findLeaf, MAX_SPLIT_RATIO, MIN_SPLIT_RATIO } from '../../shared/layout.js';
import type { ConnectionManager } from '../connection.js';
import { TerminalPane } from './TerminalPane.js';

export interface PaneTreeActions {
  onFocus: (paneId: string) => void;
  onSplit: (paneId: string, axis: 'row' | 'column') => void;
  onToggleZoom: (paneId: string) => void;
  onRequestClose: (paneId: string) => void;
  onRestart: (paneId: string) => void;
  onExited: (paneId: string) => void;
  onRatioChange: (splitId: string, ratio: number) => void;
}

interface PaneTreeProps extends PaneTreeActions {
  node: LayoutNode;
  focusedPaneId: string;
  canClose: boolean;
  mutationsDisabled: boolean;
  syncNonce: number;
  connection: ConnectionManager;
  paneLabels: Readonly<Record<string, string>>;
  onSwap: (sourcePaneId: string, targetPaneId: string) => void;
}

interface PaneTreeNodeProps extends PaneTreeProps {
  swapSource: string | null;
  dragSource: string | null;
  startDrag: (paneId: string) => void;
  endDrag: () => void;
  selectSwapPane: (paneId: string) => void;
  cancelSwap: () => void;
}

interface SplitViewProps extends PaneTreeNodeProps {
  node: Extract<LayoutNode, { type: 'split' }>;
}

function childId(node: LayoutNode): string {
  return node.type === 'leaf' ? node.paneId : node.id;
}

function SplitView({
  node,
  ...paneProps
}: SplitViewProps) {
  const { mutationsDisabled, syncNonce, onRatioChange } = paneProps;
  const groupRef = useGroupRef();
  const appliedRatio = useRef(node.ratio);
  const seenSyncNonce = useRef(syncNonce);
  const [recoveryKey, setRecoveryKey] = useState(0);
  const left = node.children[0];
  const right = node.children[1];
  const leftId = `${node.id}-first`;
  const rightId = `${node.id}-second`;
  const leftPercent = node.ratio * 100;
  const minPanelSize = `${MIN_SPLIT_RATIO * 100}%`;

  useEffect(() => {
    const forced = seenSyncNonce.current !== syncNonce;
    seenSyncNonce.current = syncNonce;
    if (!forced && appliedRatio.current === node.ratio) {
      return;
    }
    let cancelled = false;
    let timer = 0;
    let attempts = 0;
    const startedAt = Date.now();
    const sync = (): void => {
      if (cancelled) {
        return;
      }
      attempts += 1;
      const group = groupRef.current;
      if (group !== null) {
        try {
          group.setLayout({ [leftId]: leftPercent, [rightId]: 100 - leftPercent });
          appliedRatio.current = node.ratio;
          return;
        } catch {
          // The group may not have registered its panels yet; retry shortly.
        }
      }
      if (attempts < 100 && Date.now() - startedAt < 1500) {
        timer = window.setTimeout(sync, 16);
        return;
      }
      appliedRatio.current = node.ratio;
      setRecoveryKey((key) => key + 1);
    };
    sync();
    return () => {
      cancelled = true;
      if (timer !== 0) {
        window.clearTimeout(timer);
      }
    };
  }, [groupRef, leftId, leftPercent, node.ratio, rightId, syncNonce]);

  return (
    <Group
      key={recoveryKey}
      orientation={node.axis === 'row' ? 'horizontal' : 'vertical'}
      className="pane-group"
      disabled={mutationsDisabled}
      groupRef={groupRef}
      defaultLayout={{ [leftId]: leftPercent, [rightId]: 100 - leftPercent }}
      onLayoutChanged={(layout, meta) => {
        if (!meta.isUserInteraction) {
          return;
        }
        const requested = meta.requestedLayout ?? layout;
        const next = requested[leftId];
        if (typeof next !== 'number' || !Number.isFinite(next)) {
          return;
        }
        const ratio = Math.min(MAX_SPLIT_RATIO, Math.max(MIN_SPLIT_RATIO, next / 100));
        onRatioChange(node.id, ratio);
      }}
    >
      <Panel id={leftId} minSize={minPanelSize} className="pane-panel">
        <PaneTreeNode {...paneProps} key={childId(left)} node={left} />
      </Panel>
      <Separator className={`pane-separator pane-separator-${node.axis}`} />
      <Panel id={rightId} minSize={minPanelSize} className="pane-panel">
        <PaneTreeNode {...paneProps} key={childId(right)} node={right} />
      </Panel>
    </Group>
  );
}

export function PaneTree(props: PaneTreeProps) {
  const [selectedPane, setSelectedPane] = useState<string | null>(null);
  const [dragSource, setDragSource] = useState<string | null>(null);
  const swapSource = selectedPane !== null && findLeaf(props.node, selectedPane) !== null ? selectedPane : null;

  const swap = (sourcePaneId: string, targetPaneId: string): void => {
    setSelectedPane(null);
    if (!props.mutationsDisabled && sourcePaneId !== targetPaneId &&
      findLeaf(props.node, sourcePaneId) !== null && findLeaf(props.node, targetPaneId) !== null) {
      props.onSwap(sourcePaneId, targetPaneId);
    }
  };

  return (
    <PaneTreeNode
      {...props}
      swapSource={swapSource}
      dragSource={dragSource}
      startDrag={(paneId) => {
        setSelectedPane(null);
        setDragSource(paneId);
      }}
      endDrag={() => {
        setDragSource(null);
      }}
      selectSwapPane={(paneId) => {
        if (swapSource === null) {
          setSelectedPane(paneId);
        } else {
          swap(swapSource, paneId);
        }
      }}
      cancelSwap={() => {
        setSelectedPane(null);
      }}
      onSwap={swap}
    />
  );
}

function PaneTreeNode(props: PaneTreeNodeProps) {
  const { node } = props;
  if (node.type === 'leaf') {
    return (
      <TerminalPane
        key={node.paneId}
        paneId={node.paneId}
        label={props.paneLabels[node.paneId] ?? 'Pane'}
        focused={props.focusedPaneId === node.paneId}
        zoomed={false}
        canClose={props.canClose}
        mutationsDisabled={props.mutationsDisabled}
        swap={props.canClose && !props.mutationsDisabled ? {
          selected: props.swapSource === node.paneId,
          canDrop: props.dragSource !== null && props.dragSource !== node.paneId,
          select: () => {
            props.selectSwapPane(node.paneId);
          },
          cancel: props.cancelSwap,
          startDrag: () => {
            props.startDrag(node.paneId);
          },
          endDrag: props.endDrag,
          drop: () => {
            if (props.dragSource !== null) {
              props.onSwap(props.dragSource, node.paneId);
              props.endDrag();
            }
          },
        } : undefined}
        connection={props.connection}
        onFocus={() => {
          props.onFocus(node.paneId);
        }}
        onSplit={(axis) => {
          props.onSplit(node.paneId, axis);
        }}
        onToggleZoom={() => {
          props.onToggleZoom(node.paneId);
        }}
        onRequestClose={() => {
          props.onRequestClose(node.paneId);
        }}
        onRestart={() => {
          props.onRestart(node.paneId);
        }}
        onExited={() => {
          props.onExited(node.paneId);
        }}
      />
    );
  }

  return <SplitView {...props} node={node} />;
}
