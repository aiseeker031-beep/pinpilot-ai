/**
 * Pure prompt template extraction, rendering, and multi-prompt pipeline composition.
 */

const VAR_REGEX = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;

export function extractPromptVariables(template: string): string[] {
  const found = new Set<string>();
  let match: RegExpExecArray | null;
  const regex = new RegExp(VAR_REGEX.source, 'g');
  while ((match = regex.exec(template)) !== null) {
    found.add(match[1]);
  }
  return Array.from(found);
}

export function renderPromptTemplate(
  template: string,
  variables: Record<string, unknown>,
): { rendered: string; missingVariables: string[] } {
  const missing = new Set<string>();
  const rendered = template.replace(VAR_REGEX, (_full, key: string) => {
    const val = resolveNestedVar(variables, key);
    if (val === undefined || val === null || val === '') {
      missing.add(key);
      return `{{${key}}}`;
    }
    return typeof val === 'string' ? val : JSON.stringify(val);
  });

  return {
    rendered,
    missingVariables: Array.from(missing),
  };
}

function resolveNestedVar(obj: Record<string, unknown>, pathKey: string): unknown {
  if (Object.prototype.hasOwnProperty.call(obj, pathKey)) {
    return obj[pathKey];
  }
  const parts = pathKey.split('.');
  let current: unknown = obj;
  for (const p of parts) {
    if (current && typeof current === 'object' && p in (current as Record<string, unknown>)) {
      current = (current as Record<string, unknown>)[p];
    } else {
      return undefined;
    }
  }
  return current;
}

export interface ComposedPromptStep {
  name: string;
  systemInstruction?: string;
  template: string;
}

/**
 * Combines multiple prompts into a single dynamically composed instruction pipeline.
 */
export function composePromptPipeline(
  steps: ComposedPromptStep[],
  variables: Record<string, unknown>,
): {
  combinedSystemInstruction: string;
  combinedPrompt: string;
  missingVariables: string[];
} {
  const sysParts: string[] = [];
  const promptParts: string[] = [];
  const allMissing = new Set<string>();

  steps.forEach((step, idx) => {
    if (step.systemInstruction?.trim()) {
      sysParts.push(`[Stage ${idx + 1}: ${step.name}]\n${step.systemInstruction.trim()}`);
    }
    const { rendered, missingVariables } = renderPromptTemplate(step.template, variables);
    missingVariables.forEach((m) => allMissing.add(m));
    promptParts.push(`### Stage ${idx + 1}: ${step.name}\n${rendered}`);
  });

  return {
    combinedSystemInstruction: sysParts.join('\n\n'),
    combinedPrompt: promptParts.join('\n\n---\n\n'),
    missingVariables: Array.from(allMissing),
  };
}
