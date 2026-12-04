export interface LayoutLeaf {
  type: 'leaf';
  paneId: string;
}

export interface LayoutSplit {
  type: 'split';
  id: string;
  axis: 'row' | 'column';
  ratio: number;
  children: [LayoutNode, LayoutNode];
}

export type LayoutNode = LayoutLeaf | LayoutSplit;

export type SplitAxis = LayoutSplit['axis'];
export type FocusDirection = 'left' | 'right' | 'up' | 'down';

export interface PaneRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const MIN_SPLIT_RATIO = 0.08;
export const MAX_SPLIT_RATIO = 0.92;
export const MAX_LAYOUT_DEPTH = 16;

export function collectPaneIds(node: LayoutNode, output: string[] = []): string[] {
  if (node.type === 'leaf') {
    output.push(node.paneId);
    return output;
  }
  collectPaneIds(node.children[0], output);
  collectPaneIds(node.children[1], output);
  return output;
}

export function collectSplitIds(node: LayoutNode, output: string[] = []): string[] {
  if (node.type === 'leaf') {
    return output;
  }
  output.push(node.id);
  collectSplitIds(node.children[0], output);
  collectSplitIds(node.children[1], output);
  return output;
}

export function countLeaves(node: LayoutNode): number {
  return node.type === 'leaf' ? 1 : countLeaves(node.children[0]) + countLeaves(node.children[1]);
}

export function layoutDepth(node: LayoutNode): number {
  if (node.type === 'leaf') {
    return 1;
  }
  return 1 + Math.max(layoutDepth(node.children[0]), layoutDepth(node.children[1]));
}

export function findLeaf(node: LayoutNode, paneId: string): LayoutLeaf | null {
  if (node.type === 'leaf') {
    return node.paneId === paneId ? node : null;
  }
  return findLeaf(node.children[0], paneId) ?? findLeaf(node.children[1], paneId);
}

export function firstPaneId(node: LayoutNode): string {
  return node.type === 'leaf' ? node.paneId : firstPaneId(node.children[0]);
}

export function swapLeaves(root: LayoutNode, firstPaneId: string, secondPaneId: string): LayoutNode | null {
  const first = findLeaf(root, firstPaneId);
  const second = findLeaf(root, secondPaneId);
  if (first === null || second === null) {
    return null;
  }

  const visit = (node: LayoutNode): LayoutNode => {
    if (node.type === 'leaf') {
      return node === first ? second : node === second ? first : node;
    }
    const [left, right] = node.children;
    const nextLeft = visit(left);
    const nextRight = visit(right);
    return nextLeft === left && nextRight === right ? node : { ...node, children: [nextLeft, nextRight] };
  };
  return visit(root);
}

export function splitLeaf(
  root: LayoutNode,
  targetPaneId: string,
  newPaneId: string,
  splitId: string,
  axis: SplitAxis,
): LayoutNode | null {
  if (findLeaf(root, targetPaneId) === null) {
    return null;
  }

  const visit = (node: LayoutNode): LayoutNode => {
    if (node.type === 'leaf') {
      if (node.paneId !== targetPaneId) {
        return node;
      }
      return {
        type: 'split',
        id: splitId,
        axis,
        ratio: 0.5,
        children: [node, { type: 'leaf', paneId: newPaneId }],
      };
    }
    return {
      ...node,
      children: [visit(node.children[0]), visit(node.children[1])],
    };
  };

  return visit(root);
}

export function removeLeaf(root: LayoutNode, paneId: string): LayoutNode | null {
  if (root.type === 'leaf') {
    return root.paneId === paneId ? null : root;
  }

  const left = removeLeaf(root.children[0], paneId);
  const right = removeLeaf(root.children[1], paneId);

  if (left === null) {
    return right;
  }
  if (right === null) {
    return left;
  }
  return { ...root, children: [left, right] };
}

export function setSplitRatio(node: LayoutNode, splitId: string, ratio: number): LayoutNode {
  if (node.type === 'leaf') {
    return node;
  }
  if (node.id === splitId) {
    return { ...node, ratio };
  }
  return {
    ...node,
    children: [setSplitRatio(node.children[0], splitId, ratio), setSplitRatio(node.children[1], splitId, ratio)],
  };
}

export function collectPaneRects(
  node: LayoutNode,
  rect: PaneRect = { x: 0, y: 0, width: 1, height: 1 },
  output: Map<string, PaneRect> = new Map<string, PaneRect>(),
): Map<string, PaneRect> {
  if (node.type === 'leaf') {
    output.set(node.paneId, rect);
    return output;
  }

  if (node.axis === 'row') {
    const leftWidth = rect.width * node.ratio;
    collectPaneRects(
      node.children[0],
      { x: rect.x, y: rect.y, width: leftWidth, height: rect.height },
      output,
    );
    collectPaneRects(
      node.children[1],
      { x: rect.x + leftWidth, y: rect.y, width: rect.width - leftWidth, height: rect.height },
      output,
    );
  } else {
    const topHeight = rect.height * node.ratio;
    collectPaneRects(
      node.children[0],
      { x: rect.x, y: rect.y, width: rect.width, height: topHeight },
      output,
    );
    collectPaneRects(
      node.children[1],
      {
        x: rect.x,
        y: rect.y + topHeight,
        width: rect.width,
        height: rect.height - topHeight,
      },
      output,
    );
  }

  return output;
}

function overlap(startA: number, endA: number, startB: number, endB: number): number {
  return Math.min(endA, endB) - Math.max(startA, startB);
}

function centerDistance(a: PaneRect, b: PaneRect): number {
  return (
    Math.abs(a.x + a.width / 2 - (b.x + b.width / 2)) +
    Math.abs(a.y + a.height / 2 - (b.y + b.height / 2))
  );
}

export function findAdjacentPane(
  root: LayoutNode,
  paneId: string,
  direction: FocusDirection,
): string | null {
  const rects = collectPaneRects(root);
  const focused = rects.get(paneId);
  if (focused === undefined) {
    return null;
  }

  const epsilon = 1e-6;
  let best: { paneId: string; score: number } | null = null;

  for (const [candidateId, candidate] of rects) {
    if (candidateId === paneId) {
      continue;
    }

    let gap: number;
    let sharedOverlap: number;

    switch (direction) {
      case 'left':
        gap = focused.x - (candidate.x + candidate.width);
        sharedOverlap = overlap(focused.y, focused.y + focused.height, candidate.y, candidate.y + candidate.height);
        break;
      case 'right':
        gap = candidate.x - (focused.x + focused.width);
        sharedOverlap = overlap(focused.y, focused.y + focused.height, candidate.y, candidate.y + candidate.height);
        break;
      case 'up':
        gap = focused.y - (candidate.y + candidate.height);
        sharedOverlap = overlap(focused.x, focused.x + focused.width, candidate.x, candidate.x + candidate.width);
        break;
      case 'down':
        gap = candidate.y - (focused.y + focused.height);
        sharedOverlap = overlap(focused.x, focused.x + focused.width, candidate.x, candidate.x + candidate.width);
        break;
    }

    if (gap < -epsilon || sharedOverlap <= epsilon) {
      continue;
    }

    const score = Math.max(0, gap) * 10_000 + centerDistance(focused, candidate);
    if (best === null || score < best.score) {
      best = { paneId: candidateId, score };
    }
  }

  return best?.paneId ?? null;
}

export function layoutMatchesPaneSet(root: LayoutNode, paneIds: readonly string[]): boolean {
  const leaves = collectPaneIds(root);
  if (leaves.length !== paneIds.length) {
    return false;
  }
  const expected = new Set(paneIds);
  if (new Set(leaves).size !== leaves.length) {
    return false;
  }
  for (const paneId of leaves) {
    if (!expected.has(paneId)) {
      return false;
    }
  }

  const splitIds = collectSplitIds(root);
  if (new Set(splitIds).size !== splitIds.length) {
    return false;
  }

  return layoutDepth(root) <= MAX_LAYOUT_DEPTH;
}
