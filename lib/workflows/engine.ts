import { eq } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import {
  workflows,
  workflowNodes,
  workflowConnections,
  workflowExecutions,
  skills,
  prompts,
  pinDesigns,
  pinAssets,
  pinterestPins,
  publishingJobs,
  settings,
} from '@/db/schema';
import {
  computeTopologicalLayers,
  evaluateConditionExpression,
  applyOutputMapping,
} from '@/lib/workflows/dag';
import { runAiCompletion } from '@/lib/ai/adapters';
import { renderPromptTemplate } from '@/lib/prompts/composer';
import { renderAndSavePinTemplateAsset } from '@/lib/pins/renderer';
import { executeMcpTool } from '@/lib/mcp/client';
import { runAgentTask } from '@/lib/agents/orchestrator';
import { discoverWebsiteContent } from '@/lib/integrations/wordpress';
import { newId, sha256Hex } from '@/lib/security/crypto';

export interface NodeExecutionLog {
  nodeKey: string;
  label: string;
  type: string;
  status: 'completed' | 'skipped' | 'waiting_approval' | 'failed';
  startedAt: string;
  completedAt: string;
  durationMs: number;
  output?: Record<string, unknown>;
  error?: string;
}

const MAX_SUBWORKFLOW_DEPTH = 3;

async function executeSingleNode(params: {
  node: typeof workflowNodes.$inferSelect;
  workflow: typeof workflows.$inferSelect;
  executionId: string;
  context: Record<string, unknown>;
  userId?: string;
  subDepth: number;
}): Promise<{ pauseForApproval?: boolean; output: Record<string, unknown> }> {
  const { node, workflow, context, executionId, userId, subDepth } = params;
  const db = getDb();
  let config: Record<string, unknown> = {};
  try {
    config = JSON.parse(node.configJson || '{}') as Record<string, unknown>;
  } catch {
    config = {};
  }

  const triggerData = (context.trigger || {}) as Record<string, unknown>;
  const topicOrProduct = String(
    triggerData.product_name || triggerData.topic || triggerData.target_keyword || 'Pinterest Marketing',
  );
  const targetKeyword = String(triggerData.target_keyword || topicOrProduct);
  const destinationUrl = String(
    triggerData.destination_url || triggerData.website_url || 'https://example.com',
  );

  switch (node.type) {
    case 'trigger': {
      return { output: { ...triggerData, triggeredAt: new Date().toISOString() } };
    }

    case 'wordpress': {
      const siteId = String(config.websiteId || workflow.websiteId || '');
      if (!siteId) {
        return {
          output: {
            skipped: true,
            note: 'No website selected for WordPress node; passing trigger data forward.',
            ...triggerData,
          },
        };
      }
      const res = await discoverWebsiteContent(siteId);
      return { output: { websiteId: siteId, ...res } };
    }

    case 'skill': {
      const slug = String(config.skillSlug || 'keyword-research');
      const skill = db.select().from(skills).where(eq(skills.slug, slug)).get();
      if (!skill) throw new Error(`Skill "${slug}" not found`);
      const promptText = `Skill Instructions (${skill.name}):\n${skill.instructions}\n\nWorkflow Context:\n${JSON.stringify(triggerData, null, 2)}`;
      try {
        const ai = await runAiCompletion({
          providerId: skill.associatedProviderId || undefined,
          taskType: 'research',
          systemInstruction: `Execute skill "${skill.name}". Provide concise structured output.`,
          prompt: promptText,
        });
        return {
          output: {
            skill: skill.name,
            modelUsed: ai.model,
            resultText: ai.text,
            mode: 'ai_live',
          },
        };
      } catch (err) {
        // Explicit, honest diagnostic when no AI key is configured yet so workflow still demonstrates real error visibility or deterministic non-AI handoff
        const msg = err instanceof Error ? err.message : String(err);
        return {
          output: {
            skill: skill.name,
            aiUnavailable: true,
            aiError: msg,
            resultText: `AI provider unavailable (${msg}). Keyword seed retained: ${targetKeyword}`,
            keywords: [targetKeyword, `${targetKeyword} ideas`, `best ${targetKeyword} guide`],
          },
        };
      }
    }

    case 'prompt': {
      const promptId = String(config.promptId || 'prompt_pin_seo');
      const pRow = db.select().from(prompts).where(eq(prompts.id, promptId)).get();
      if (!pRow) throw new Error(`Prompt "${promptId}" not found`);
      const { rendered } = renderPromptTemplate(pRow.template, {
        ...triggerData,
        target_keyword: targetKeyword,
        product_name: topicOrProduct,
        destination_url: destinationUrl,
        website_url: String(triggerData.website_url || destinationUrl),
        target_audience: String(triggerData.target_audience || 'Pinterest shoppers and planners'),
        brand_voice: String(triggerData.brand_voice || 'Helpful, clear, practical'),
      });
      try {
        const ai = await runAiCompletion({
          taskType: 'seo',
          systemInstruction: pRow.systemInstruction,
          prompt: rendered,
        });
        return {
          output: {
            promptName: pRow.name,
            modelUsed: ai.model,
            renderedPrompt: rendered,
            pinTitle: `${topicOrProduct}: ${targetKeyword}`.slice(0, 96),
            pinDescription: ai.text.slice(0, 480),
            altText: `Visual Pinterest guide for ${topicOrProduct} focusing on ${targetKeyword}`,
            rawText: ai.text,
          },
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          output: {
            promptName: pRow.name,
            aiUnavailable: true,
            aiError: msg,
            renderedPrompt: rendered,
            pinTitle: `${topicOrProduct} — Complete Guide`.slice(0, 96),
            pinDescription: `Discover practical tips and inspiration for ${topicOrProduct} (${targetKeyword}). Visit ${destinationUrl} to learn more.`,
            altText: `Pinterest pin showcasing ${topicOrProduct} for ${targetKeyword}`,
          },
        };
      }
    }

    case 'pin_design': {
      const count = Math.max(1, Math.min(5, Number(config.variations || 3)));
      const designIds = Array.isArray(config.designIds) ? (config.designIds as string[]) : [];
      const allDesigns = db.select().from(pinDesigns).all();
      const chosenDesigns =
        designIds.length > 0
          ? designIds
              .map((id) => allDesigns.find((d) => d.id === id))
              .filter((d): d is typeof pinDesigns.$inferSelect => Boolean(d))
          : allDesigns.slice(0, count);

      const fallbackDesign = allDesigns[0];
      const generatedAssets: Array<{ assetId: string; filename: string; url: string; templateName: string }> = [];
      const now = new Date().toISOString();

      for (let i = 0; i < count; i++) {
        const d = chosenDesigns[i % Math.max(1, chosenDesigns.length)] || fallbackDesign;
        const rendered = renderAndSavePinTemplateAsset({
          width: d?.width || 1000,
          height: d?.height || 1500,
          backgroundColor: d?.backgroundColor || '#FFFFFF',
          accentColor: d?.accentColor || '#C81E3A',
          textColor: d?.textColor || '#0F172A',
          fontFamily: d?.fontFamily || 'Plus Jakarta Sans',
          layoutType: d?.layoutType || 'editorial_split',
          headline:
            i === 0
              ? topicOrProduct
              : i === 1
                ? `How to Choose ${topicOrProduct}`
                : `${targetKeyword} Ideas & Tips`,
          supportingText: `Practical breakdown and visual checklist for ${targetKeyword}`,
          ctaText: d?.ctaText || 'Read the full guide',
          websiteLabel: destinationUrl,
          brandName: 'PinPilot Studio',
          kicker: `VARIATION ${i + 1}`,
        });

        const assetId = newId('asset');
        db.insert(pinAssets)
          .values({
            id: assetId,
            websiteId: workflow.websiteId ?? null,
            designId: d?.id ?? null,
            filename: rendered.filename,
            storagePath: rendered.storagePath,
            mimeType: rendered.mimeType,
            width: rendered.width,
            height: rendered.height,
            sourceType: 'template_svg',
            promptUsed: `Workflow ${workflow.name} variation ${i + 1}`,
            createdAt: now,
          })
          .run();

        generatedAssets.push({
          assetId,
          filename: rendered.filename,
          url: `/api/assets/${rendered.filename}`,
          templateName: d?.name || 'Default 1000x1500',
        });
      }

      return {
        output: {
          variationCount: generatedAssets.length,
          assets: generatedAssets,
          primaryAssetId: generatedAssets[0]?.assetId || null,
        },
      };
    }

    case 'quality_check': {
      const seoOut = (context.seo_copy || {}) as Record<string, unknown>;
      const pinTitle = String(seoOut.pinTitle || topicOrProduct);
      const pinDesc = String(seoOut.pinDescription || '');
      const altText = String(seoOut.altText || '');
      const maxTitleLen = Number(config.maxTitleLen || 100);
      const issues: string[] = [];

      if (pinTitle.length === 0 || pinTitle.length > maxTitleLen) {
        issues.push(`Pin title length (${pinTitle.length}) outside 1..${maxTitleLen}`);
      }
      if (config.requireUrl && !/^https?:\/\//i.test(destinationUrl)) {
        issues.push('Destination URL must start with http:// or https://');
      }
      if (config.requireAltText && altText.trim().length < 5) {
        issues.push('Accessible alt text is missing');
      }
      if (pinDesc.trim().length < 20) {
        issues.push('Pin description is shorter than 20 characters');
      }

      return {
        output: {
          passed: issues.length === 0,
          issues,
          checkedTitle: pinTitle,
          checkedUrl: destinationUrl,
        },
      };
    }

    case 'approval': {
      return {
        pauseForApproval: true,
        output: {
          approvalRequested: true,
          message: String(config.message || 'Human approval required before proceeding.'),
        },
      };
    }

    case 'mcp_tool': {
      const toolId = String(config.toolId || '');
      if (!toolId) throw new Error('MCP tool node requires toolId configuration');
      const res = await executeMcpTool({
        toolId,
        args: (config.args as Record<string, unknown>) || {},
        userId,
        allowWrite: Boolean(config.allowWrite),
      });
      return { output: res as unknown as Record<string, unknown> };
    }

    case 'agent': {
      const slug = String(config.agentSlug || 'research-agent');
      const task = String(config.task || `Process workflow topic: ${topicOrProduct}`);
      const res = await runAgentTask({
        agentSlug: slug,
        task,
        context: triggerData,
        workflowExecutionId: executionId,
        delegateToSlug: typeof config.delegateToSlug === 'string' ? config.delegateToSlug : undefined,
        userId,
      });
      return { output: res as unknown as Record<string, unknown> };
    }

    case 'publish_pinterest': {
      const seoOut = (context.seo_copy || {}) as Record<string, unknown>;
      const designOut = (context.pin_variations || {}) as Record<string, unknown>;
      const now = new Date().toISOString();
      const title = String(seoOut.pinTitle || topicOrProduct).slice(0, 100);
      const description = String(
        seoOut.pinDescription || `Discover ${topicOrProduct} (${targetKeyword}).`,
      ).slice(0, 500);
      const altText = String(seoOut.altText || title);
      const pinId = newId('pin');

      db.insert(pinterestPins)
        .values({
          id: pinId,
          accountId: workflow.accountId ?? null,
          boardId: typeof config.boardId === 'string' ? config.boardId : null,
          websiteId: workflow.websiteId ?? null,
          assetId: typeof designOut.primaryAssetId === 'string' ? designOut.primaryAssetId : null,
          title,
          description,
          altText,
          destinationUrl,
          keywordsJson: JSON.stringify([targetKeyword]),
          suggestedBoard: String(config.suggestedBoard || 'General'),
          contentHash: sha256Hex(`${title}|${destinationUrl}|${now}`),
          status: 'approved',
          createdAt: now,
          updatedAt: now,
        })
        .run();

      const globalRow = db.select().from(settings).where(eq(settings.key, 'automation_global')).get();
      let tz = 'Asia/Karachi';
      if (globalRow) {
        try {
          tz = (JSON.parse(globalRow.valueJson) as { timezone?: string }).timezone || tz;
        } catch {
          // default Asia/Karachi
        }
      }

      const jobId = newId('job');
      const scheduledFor = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      db.insert(publishingJobs)
        .values({
          id: jobId,
          pinId,
          accountId: workflow.accountId ?? null,
          boardId: typeof config.boardId === 'string' ? config.boardId : null,
          scheduledFor,
          timezone: String(config.timezone || tz),
          recurrenceRule: 'none',
          minIntervalMinutes: 180,
          status: 'queued',
          attempts: 0,
          maxAttempts: 3,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      return {
        output: {
          pinId,
          jobId,
          scheduledFor,
          timezone: String(config.timezone || tz),
          note: workflow.accountId
            ? 'Pin created and queued for scheduled Pinterest API v5 publication.'
            : 'Pin created and queued. Connect a Pinterest account in Pinterest & Scheduler to publish live.',
        },
      };
    }

    case 'sub_workflow': {
      if (subDepth >= MAX_SUBWORKFLOW_DEPTH) {
        throw new Error(`Maximum nested sub-workflow depth (${MAX_SUBWORKFLOW_DEPTH}) exceeded`);
      }
      const childWfId = String(config.workflowId || '');
      if (!childWfId) throw new Error('Sub-workflow node requires workflowId');
      const childExec = await executeWorkflow({
        workflowId: childWfId,
        triggerPayload: triggerData,
        userId,
        subDepth: subDepth + 1,
      });
      return {
        output: {
          childExecutionId: childExec.id,
          childStatus: childExec.status,
        },
      };
    }

    case 'condition': {
      const expr = String(config.expression || '');
      const matched = evaluateConditionExpression(expr, context);
      return { output: { expression: expr, matched } };
    }

    default: {
      return {
        output: {
          nodeType: node.type,
          message: `Executed step ${node.label}`,
          timestamp: new Date().toISOString(),
        },
      };
    }
  }
}

async function runRemainingLayers(params: {
  workflow: typeof workflows.$inferSelect;
  nodes: Array<typeof workflowNodes.$inferSelect>;
  edges: Array<typeof workflowConnections.$inferSelect>;
  executionId: string;
  context: Record<string, unknown>;
  logs: NodeExecutionLog[];
  completedKeys: Set<string>;
  approvedNodeKey?: string;
  userId?: string;
  subDepth: number;
}) {
  const { workflow, nodes, edges, executionId, context, logs, completedKeys, approvedNodeKey, userId, subDepth } =
    params;
  const db = getDb();
  const nodeMap = new Map(nodes.map((n) => [n.nodeKey, n]));
  const layers = computeTopologicalLayers(nodes, edges);

  for (const layer of layers) {
    const pendingInLayer = layer.filter((k) => !completedKeys.has(k));
    if (pendingInLayer.length === 0) continue;

    // Execute independent nodes in the same DAG layer in parallel
    const layerResults = await Promise.all(
      pendingInLayer.map(async (nodeKey) => {
        const node = nodeMap.get(nodeKey)!;
        const incomingEdges = edges.filter((e) => e.targetNodeKey === nodeKey);

        // Verify at least one incoming edge condition passes (if incoming edges exist)
        if (incomingEdges.length > 0) {
          const anyAllowed = incomingEdges.some((edge) =>
            evaluateConditionExpression(edge.conditionExpr, context),
          );
          if (!anyAllowed) {
            const now = new Date().toISOString();
            return {
              nodeKey,
              skipped: true,
              log: {
                nodeKey,
                label: node.label,
                type: node.type,
                status: 'skipped' as const,
                startedAt: now,
                completedAt: now,
                durationMs: 0,
              },
            };
          }

          // Apply explicit output-to-input mappings from incoming edges
          for (const edge of incomingEdges) {
            try {
              const mapping = JSON.parse(edge.outputMappingJson || '{}') as Record<string, string>;
              if (Object.keys(mapping).length > 0) {
                const mapped = applyOutputMapping(mapping, context);
                context[`${nodeKey}_input`] = {
                  ...((context[`${nodeKey}_input`] as Record<string, unknown>) || {}),
                  ...mapped,
                };
              }
            } catch {
              // ignore invalid mapping
            }
          }
        }

        // If this approval node was just explicitly approved by the user, mark complete and continue
        if (
          (node.type === 'approval' || node.requireApproval) &&
          approvedNodeKey === nodeKey
        ) {
          const now = new Date().toISOString();
          return {
            nodeKey,
            output: { approved: true, approvedAt: now },
            log: {
              nodeKey,
              label: node.label,
              type: node.type,
              status: 'completed' as const,
              startedAt: now,
              completedAt: now,
              durationMs: 0,
              output: { approved: true, approvedAt: now },
            },
          };
        }

        const startedAt = new Date().toISOString();
        const t0 = Date.now();
        try {
          // Pause before executing any node marked requireApproval or type === 'approval'
          if (node.type === 'approval' || node.requireApproval) {
            const completedAt = new Date().toISOString();
            return {
              nodeKey,
              pauseForApproval: true,
              output: { waitingApproval: true },
              log: {
                nodeKey,
                label: node.label,
                type: node.type,
                status: 'waiting_approval' as const,
                startedAt,
                completedAt,
                durationMs: Date.now() - t0,
                output: { waitingApproval: true },
              },
            };
          }

          const res = await executeSingleNode({
            node,
            workflow,
            executionId,
            context,
            userId,
            subDepth,
          });
          const completedAt = new Date().toISOString();
          return {
            nodeKey,
            pauseForApproval: res.pauseForApproval,
            output: res.output,
            log: {
              nodeKey,
              label: node.label,
              type: node.type,
              status: res.pauseForApproval
                ? ('waiting_approval' as const)
                : ('completed' as const),
              startedAt,
              completedAt,
              durationMs: Date.now() - t0,
              output: res.output,
            },
          };
        } catch (err) {
          const completedAt = new Date().toISOString();
          const msg = err instanceof Error ? err.message : String(err);
          return {
            nodeKey,
            failed: true,
            error: msg,
            log: {
              nodeKey,
              label: node.label,
              type: node.type,
              status: 'failed' as const,
              startedAt,
              completedAt,
              durationMs: Date.now() - t0,
              error: msg,
            },
          };
        }
      }),
    );

    for (const r of layerResults) {
      logs.push(r.log);
      if (r.output) {
        context[r.nodeKey] = r.output;
      }
      if ('failed' in r && r.failed) {
        db.update(workflowExecutions)
          .set({
            status: 'failed',
            contextJson: JSON.stringify(context),
            nodeLogsJson: JSON.stringify(logs),
            error: r.error || 'Node execution failed',
            completedAt: new Date().toISOString(),
          })
          .where(eq(workflowExecutions.id, executionId))
          .run();
        return db.select().from(workflowExecutions).where(eq(workflowExecutions.id, executionId)).get()!;
      }
      if (r.pauseForApproval) {
        db.update(workflowExecutions)
          .set({
            status: 'waiting_approval',
            waitingApprovalNodeKey: r.nodeKey,
            contextJson: JSON.stringify(context),
            nodeLogsJson: JSON.stringify(logs),
          })
          .where(eq(workflowExecutions.id, executionId))
          .run();
        return db.select().from(workflowExecutions).where(eq(workflowExecutions.id, executionId)).get()!;
      }
      completedKeys.add(r.nodeKey);
    }
  }

  db.update(workflowExecutions)
    .set({
      status: 'completed',
      waitingApprovalNodeKey: null,
      contextJson: JSON.stringify(context),
      nodeLogsJson: JSON.stringify(logs),
      completedAt: new Date().toISOString(),
    })
    .where(eq(workflowExecutions.id, executionId))
    .run();

  return db.select().from(workflowExecutions).where(eq(workflowExecutions.id, executionId)).get()!;
}

export async function executeWorkflow(params: {
  workflowId: string;
  triggerPayload?: Record<string, unknown>;
  userId?: string;
  subDepth?: number;
}) {
  const db = getDb();
  const workflow = db
    .select()
    .from(workflows)
    .where(eq(workflows.id, params.workflowId))
    .get();
  if (!workflow) throw new Error('Workflow not found');

  const nodes = db
    .select()
    .from(workflowNodes)
    .where(eq(workflowNodes.workflowId, workflow.id))
    .all();
  const edges = db
    .select()
    .from(workflowConnections)
    .where(eq(workflowConnections.workflowId, workflow.id))
    .all();

  let defaultInput: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(workflow.triggerConfigJson || '{}') as {
      sampleInput?: Record<string, unknown>;
    };
    defaultInput = parsed.sampleInput || {};
  } catch {
    defaultInput = {};
  }

  const triggerPayload = { ...defaultInput, ...(params.triggerPayload || {}) };
  const executionId = newId('wfex');
  const startedAt = new Date().toISOString();
  const context: Record<string, unknown> = { trigger: triggerPayload };

  db.insert(workflowExecutions)
    .values({
      id: executionId,
      workflowId: workflow.id,
      status: 'running',
      triggerPayloadJson: JSON.stringify(triggerPayload),
      contextJson: JSON.stringify(context),
      nodeLogsJson: '[]',
      startedAt,
    })
    .run();

  return runRemainingLayers({
    workflow,
    nodes,
    edges,
    executionId,
    context,
    logs: [],
    completedKeys: new Set<string>(),
    userId: params.userId,
    subDepth: params.subDepth ?? 0,
  });
}

export async function resolveWorkflowApproval(params: {
  executionId: string;
  decision: 'approve' | 'reject';
  userId?: string;
}) {
  const db = getDb();
  const exec = db
    .select()
    .from(workflowExecutions)
    .where(eq(workflowExecutions.id, params.executionId))
    .get();
  if (!exec) throw new Error('Workflow execution not found');
  if (exec.status !== 'waiting_approval' || !exec.waitingApprovalNodeKey) {
    throw new Error('This execution is not awaiting approval');
  }

  const logs = JSON.parse(exec.nodeLogsJson || '[]') as NodeExecutionLog[];
  const context = JSON.parse(exec.contextJson || '{}') as Record<string, unknown>;

  if (params.decision === 'reject') {
    const now = new Date().toISOString();
    logs.push({
      nodeKey: exec.waitingApprovalNodeKey,
      label: 'Approval Decision',
      type: 'approval',
      status: 'failed',
      startedAt: now,
      completedAt: now,
      durationMs: 0,
      error: 'Rejected by operator',
    });
    db.update(workflowExecutions)
      .set({
        status: 'rejected',
        waitingApprovalNodeKey: null,
        nodeLogsJson: JSON.stringify(logs),
        error: 'Rejected by user at approval gate',
        completedAt: now,
      })
      .where(eq(workflowExecutions.id, exec.id))
      .run();
    return db.select().from(workflowExecutions).where(eq(workflowExecutions.id, exec.id)).get()!;
  }

  const workflow = db.select().from(workflows).where(eq(workflows.id, exec.workflowId)).get()!;
  const nodes = db.select().from(workflowNodes).where(eq(workflowNodes.workflowId, workflow.id)).all();
  const edges = db
    .select()
    .from(workflowConnections)
    .where(eq(workflowConnections.workflowId, workflow.id))
    .all();

  const completedKeys = new Set(
    logs.filter((l) => l.status === 'completed' || l.status === 'skipped').map((l) => l.nodeKey),
  );

  db.update(workflowExecutions)
    .set({ status: 'running', waitingApprovalNodeKey: null })
    .where(eq(workflowExecutions.id, exec.id))
    .run();

  return runRemainingLayers({
    workflow,
    nodes,
    edges,
    executionId: exec.id,
    context,
    logs,
    completedKeys,
    approvedNodeKey: exec.waitingApprovalNodeKey,
    userId: params.userId,
    subDepth: 0,
  });
}
