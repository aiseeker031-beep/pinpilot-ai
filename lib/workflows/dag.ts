export interface DagNode {
  nodeKey: string;
  type: string;
  label: string;
}

export interface DagEdge {
  sourceNodeKey: string;
  targetNodeKey: string;
  conditionExpr?: string | null;
}

/**
 * Computes topological execution layers so independent branches can run in parallel.
 * Throws if a circular dependency cycle exists in the workflow graph.
 */
export function computeTopologicalLayers(
  nodes: DagNode[],
  edges: DagEdge[],
): string[][] {
  const nodeKeys = new Set(nodes.map((n) => n.nodeKey));
  const inDegree = new Map<string, number>();
  const adjacency = new Map<string, string[]>();

  for (const key of nodeKeys) {
    inDegree.set(key, 0);
    adjacency.set(key, []);
  }

  for (const edge of edges) {
    if (!nodeKeys.has(edge.sourceNodeKey) || !nodeKeys.has(edge.targetNodeKey)) {
      continue;
    }
    adjacency.get(edge.sourceNodeKey)!.push(edge.targetNodeKey);
    inDegree.set(edge.targetNodeKey, (inDegree.get(edge.targetNodeKey) || 0) + 1);
  }

  const layers: string[][] = [];
  let queue = Array.from(inDegree.entries())
    .filter(([, deg]) => deg === 0)
    .map(([k]) => k);

  let processedCount = 0;
  while (queue.length > 0) {
    layers.push([...queue]);
    const nextQueue: string[] = [];
    for (const current of queue) {
      processedCount++;
      for (const neighbor of adjacency.get(current) || []) {
        const nextDeg = (inDegree.get(neighbor) || 1) - 1;
        inDegree.set(neighbor, nextDeg);
        if (nextDeg === 0) nextQueue.push(neighbor);
      }
    }
    queue = nextQueue;
  }

  if (processedCount !== nodeKeys.size) {
    throw new Error('Workflow contains a circular dependency cycle');
  }

  return layers;
}

export function resolveContextPath(context: Record<string, unknown>, dotPath: string): unknown {
  const parts = dotPath.split('.').map((p) => p.trim()).filter(Boolean);
  let cur: unknown = context;
  for (const p of parts) {
    if (cur && typeof cur === 'object' && p in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[p];
    } else {
      return undefined;
    }
  }
  return cur;
}

/**
 * Safely evaluates simple workflow branch conditions without eval() or new Function().
 * Supported forms:
 *   "quality_check.passed == true"
 *   "quality_check.score >= 80"
 *   "trigger.product_name != ''"
 *   "trigger.target_keyword contains coffee"
 *   "quality_check.passed" (truthiness)
 */
export function evaluateConditionExpression(
  expr: string | null | undefined,
  context: Record<string, unknown>,
): boolean {
  if (!expr || !expr.trim()) return true;
  const trimmed = expr.trim();

  const operators = ['==', '!=', '>=', '<=', '>', '<', ' contains '];
  for (const op of operators) {
    const idx = trimmed.indexOf(op);
    if (idx !== -1) {
      const leftKey = trimmed.slice(0, idx).trim();
      const rawRight = trimmed.slice(idx + op.length).trim().replace(/^['"]|['"]$/g, '');
      const leftVal = resolveContextPath(context, leftKey);

      if (op === '==') return String(leftVal ?? '') === rawRight;
      if (op === '!=') return String(leftVal ?? '') !== rawRight;
      if (op === '>=') return Number(leftVal) >= Number(rawRight);
      if (op === '<=') return Number(leftVal) <= Number(rawRight);
      if (op === '>') return Number(leftVal) > Number(rawRight);
      if (op === '<') return Number(leftVal) < Number(rawRight);
      if (op === ' contains ') {
        return String(leftVal ?? '').toLowerCase().includes(rawRight.toLowerCase());
      }
    }
  }

  return Boolean(resolveContextPath(context, trimmed));
}

/**
 * Resolves {{path.to.field}} templates inside node config or output mappings.
 */
export function applyOutputMapping(
  mapping: Record<string, string>,
  context: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [targetKey, templateExpr] of Object.entries(mapping)) {
    const exactMatch = templateExpr.match(/^\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}$/);
    if (exactMatch) {
      result[targetKey] = resolveContextPath(context, exactMatch[1]);
    } else {
      result[targetKey] = templateExpr.replace(
        /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g,
        (_m, p: string) => {
          const val = resolveContextPath(context, p);
          return val === undefined || val === null ? '' : String(val);
        },
      );
    }
  }
  return result;
}
