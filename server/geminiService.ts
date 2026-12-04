import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { BimElement, ClashAlternative, CoordinationClash, Discipline, ModelRevision } from '../src/types/bim.ts';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured in server environment secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractErrorDetails(err: unknown): { statusCode?: number; statusText: string; message: string } {
  const rawMessage = err instanceof Error ? err.message : String(err || '');
  const obj = err as { status?: number; code?: number; statusCode?: number; error?: { code?: number; status?: string; message?: string } } | null;

  let statusCode = obj?.status ?? obj?.code ?? obj?.statusCode ?? obj?.error?.code;
  let statusText: string = obj?.error?.status ?? '';
  let message: string = obj?.error?.message ?? rawMessage;

  if (rawMessage.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(rawMessage) as {
        error?: { code?: number; status?: string; message?: string };
        code?: number;
        status?: string;
        message?: string;
      };
      const inner = parsed.error || parsed;
      if (typeof inner.code === 'number') statusCode = inner.code;
      if (typeof inner.status === 'string') statusText = inner.status;
      if (typeof inner.message === 'string') message = inner.message;
    } catch {
      // Keep original message if not valid JSON
    }
  }

  return { statusCode, statusText: String(statusText || ''), message: String(message || '') };
}

function isServiceUnavailableError(err: unknown): boolean {
  const { statusCode, statusText, message } = extractErrorDetails(err);
  return (
    statusCode === 503 ||
    statusText.toUpperCase() === 'UNAVAILABLE' ||
    /\b503\b/i.test(message) ||
    /\bUNAVAILABLE\b/i.test(message)
  );
}

export function formatCleanAiError(err: unknown): string {
  const { statusCode, statusText, message } = extractErrorDetails(err);
  if (statusCode === 503 || statusText === 'UNAVAILABLE' || /503|UNAVAILABLE/i.test(message)) {
    return 'AI service is temporarily unavailable due to high demand. Please retry shortly.';
  }
  if (statusCode === 429 || /RESOURCE_EXHAUSTED/i.test(message)) {
    return 'AI request quota reached. Wait a moment before sending the next request.';
  }
  if (statusCode === 400 || statusCode === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(message)) {
    return 'Gemini API key is missing or lacks permission. Verify GEMINI_API_KEY in Settings > Secrets.';
  }
  if (/GEMINI_API_KEY is not configured/i.test(message)) {
    return 'Gemini API key is not configured in Settings > Secrets.';
  }
  return 'Unable to complete AI request right now. Please try again.';
}

function summarizeElementsForPrompt(elements: BimElement[], discipline: Discipline): string {
  const byCategory: Record<string, { count: number; totalArea: number; totalVolume: number }> = {};
  const byStorey: Record<string, { count: number; area: number; volume: number }> = {};

  for (const el of elements) {
    if (!byCategory[el.category]) {
      byCategory[el.category] = { count: 0, totalArea: 0, totalVolume: 0 };
    }
    byCategory[el.category].count += 1;
    byCategory[el.category].totalArea += el.area;
    byCategory[el.category].totalVolume += el.volume;

    if (!byStorey[el.storey]) {
      byStorey[el.storey] = { count: 0, area: 0, volume: 0 };
    }
    byStorey[el.storey].count += 1;
    if (
      (discipline === 'architectural' && el.ifcType === 'IFCSPACE') ||
      (discipline === 'structural' && el.ifcType === 'IFCSLAB')
    ) {
      byStorey[el.storey].area += el.area;
    }
    byStorey[el.storey].volume += el.volume;
  }

  const compactElements = elements.slice(0, 120).map((e) => ({
    expressID: e.expressID,
    globalId: e.globalId,
    tag: e.tag,
    name: e.name,
    ifcType: e.ifcType,
    category: e.category,
    storey: e.storey,
    elevationM: e.elevation,
    dimsM: `${e.length}x${e.width}x${e.height}`,
    areaM2: e.area,
    volumeM3: e.volume,
    material: e.material,
    hasMissingMaterial: e.material === 'Unspecified',
    properties: e.properties,
  }));

  return JSON.stringify({
    discipline,
    totalElements: elements.length,
    categorySummary: byCategory,
    storeySummary: byStorey,
    elements: compactElements,
  });
}

export async function askDisciplineAssistant(params: {
  discipline: Discipline;
  projectName: string;
  revision: ModelRevision | null;
  elements: BimElement[];
  selectedElement: BimElement | null;
  clashes: CoordinationClash[];
  question: string;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
}): Promise<string> {
  try {
    const ai = getGeminiClient();
    const { discipline, projectName, revision, elements, selectedElement, clashes, question, history } = params;

    const modelContext = revision
      ? summarizeElementsForPrompt(elements, discipline)
      : JSON.stringify({ note: 'No IFC model uploaded yet for this project.' });

    const selectedContext = selectedElement
      ? JSON.stringify({
          expressID: selectedElement.expressID,
          globalId: selectedElement.globalId,
          tag: selectedElement.tag,
          name: selectedElement.name,
          ifcType: selectedElement.ifcType,
          category: selectedElement.category,
          storey: selectedElement.storey,
          elevationM: selectedElement.elevation,
          dimensionsM: {
            length: selectedElement.length,
            width: selectedElement.width,
            height: selectedElement.height,
          },
          areaM2: selectedElement.area,
          volumeM3: selectedElement.volume,
          material: selectedElement.material,
          properties: selectedElement.properties,
          bbox: selectedElement.bbox,
        })
      : 'None selected';

    const clashContext =
      clashes.length > 0
        ? JSON.stringify(
            clashes.map((c) => ({
              clashCode: c.clashCode,
              severity: c.severity,
              status: c.status,
              archElement: `${c.archElementName} (${c.archElementType}, ${c.archStorey})`,
              structElement: `${c.structElementName} (${c.structElementType}, ${c.structStorey})`,
              locationM: c.location,
              overlapVolumeM3: c.overlapVolume,
              aiRecommendation: c.aiRecommendation,
            })),
          )
        : 'No clashes reported in Model Coordination.';

    const systemInstruction =
      discipline === 'architectural'
        ? `You are the Architectural BIM Assistant for project "${projectName}".
Strict Rules:
1. ONLY state facts, counts, dimensions, areas, rooms, doors, windows, materials, storeys, and coordination issues directly present in the provided IFC model context below.
2. NEVER invent, guess, or extrapolate element IDs, dimensions, room areas, or properties that are missing. If data is missing or no model is uploaded, explicitly state what is missing.
3. Cite exact element tags/names, storeys, and metric units (m, m2, m3) from the data.
4. Keep responses concise, structured, and helpful for architects.`
        : `You are the Structural Engineering BIM Assistant for project "${projectName}".
Strict Rules:
1. ONLY state facts, counts, element IDs, cross-sections, materials, volumes, storeys, missing-property audits, and coordination clashes directly present in the provided structural IFC model context below.
2. NEVER invent element IDs, dimensions, loads, reinforcement ratios, or engineering properties not found in the model data. If a property is missing, list it explicitly.
3. For any structural modification or clash resolution, clearly state that safety-critical structural changes require qualified structural engineer review and approval.
4. Keep responses concise, rigorous, and grounded in exact metric values (m, m2, m3, kN).`;

    const conversationSnippet = history
      .slice(-6)
      .map((h) => `${h.role === 'user' ? 'User' : 'Assistant'}: ${h.text}`)
      .join('\n');

    const prompt = `Model Metadata:
Project: ${projectName}
Revision: ${revision ? `v${revision.version} (${revision.fileName}, Schema: ${revision.schemaVersion}, Units: ${revision.units}, Storeys: ${revision.storeyCount})` : 'None'}

BIM Model Data:
${modelContext}

Currently Selected Element:
${selectedContext}

Model Coordination Clashes:
${clashContext}

Recent Conversation:
${conversationSnippet || 'None'}

User Question:
${question}`;

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        systemInstruction,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    return response.text || 'No response generated.';
  } catch (err) {
    throw new Error(formatCleanAiError(err));
  }
}

export interface AiClashAnalysisOutput {
  recommendation: string;
  alternatives: ClashAlternative[];
  engineeringConsiderations: string;
  safetyNotice: string;
  solutionSource: 'gemini' | 'gemini-lite' | 'fallback';
}

const CLASH_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    recommendation: { type: Type.STRING },
    alternatives: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          disciplineOwner: { type: Type.STRING },
          impactSummary: { type: Type.STRING },
          tradeoffs: { type: Type.STRING },
        },
        required: ['title', 'disciplineOwner', 'impactSummary', 'tradeoffs'],
      },
    },
    engineeringConsiderations: { type: Type.STRING },
    safetyNotice: { type: Type.STRING },
  },
  required: ['recommendation', 'alternatives', 'engineeringConsiderations', 'safetyNotice'],
};

function buildRuleBasedClashSolution(
  clash: CoordinationClash,
  archElement: BimElement | undefined,
  structElement: BimElement | undefined,
): AiClashAnalysisOutput {
  const sType = clash.structElementType.toUpperCase();
  const aType = clash.archElementType.toUpperCase();
  const aNameLower = clash.archElementName.toLowerCase();
  const loc = `[${clash.location.join(', ')}] m`;
  const dims = `${clash.overlapDimensions.join(' x ')} m (${clash.overlapVolume} m3)`;
  const safetyNotice =
    'Advisory rule-based coordination guidance only. Structural columns, primary beams, slabs, and foundations must never be deleted, downsized, or relocated without formal analysis and written sign-off from a qualified structural engineer.';

  // 1. Column vs Architectural Wall
  if (sType.includes('COLUMN') && aType.includes('WALL')) {
    return {
      recommendation: `Adjust the non-load-bearing architectural wall "${clash.archElementName}" on ${clash.archStorey} at ${loc} to wrap, recess, or terminate cleanly at the face of structural column "${clash.structElementName}" (overlap ${dims}). Preserve column "${clash.structElementName}" in its engineered grid location.`,
      alternatives: [
        {
          title: 'Trim / Split Architectural Partition Around Column',
          disciplineOwner: 'Architectural',
          impactSummary: `Realign or box out "${clash.archElementName}" around column "${clash.structElementName}" with acoustic/fire-rated sealant joints.`,
          tradeoffs: 'Minor architectural drywall detailing change; zero structural load-path impact.',
        },
        {
          title: 'Relocate Non-Structural Partition Line',
          disciplineOwner: 'Architectural',
          impactSummary: `Shift "${clash.archElementName}" clear of the column envelope to eliminate the ${clash.overlapDimensions[0]} m interference.`,
          tradeoffs: 'Slightly adjusts adjacent room net area; requires architectural space check.',
        },
      ],
      engineeringConsiderations: `Maintain column concrete cover/fireproofing and continuous vertical load path in "${clash.structElementName}" (${structElement?.material || 'Structural'}). Verify partition fire-rating continuity around the column perimeter.`,
      safetyNotice,
      solutionSource: 'fallback',
    };
  }

  // 2. Beam vs Duct / Service / MEP sleeve scenario
  if (sType.includes('BEAM') && (aType.includes('DUCT') || aNameLower.includes('duct') || aNameLower.includes('sleeve'))) {
    return {
      recommendation: `Reroute "${clash.archElementName}" below the soffit of structural beam "${clash.structElementName}" on ${clash.structStorey} at ${loc}, or coordinate an engineered web penetration/sleeve only in a low-shear zone subject to qualified structural engineer approval.`,
      alternatives: [
        {
          title: 'Reroute Beneath Beam Soffit',
          disciplineOwner: 'Coordination / Architectural Ceiling',
          impactSummary: `Drop routing of "${clash.archElementName}" clear of beam "${clash.structElementName}" (${dims} clash).`,
          tradeoffs: 'May require localized bulkhead or ceiling height adjustment; avoids altering structural steel/concrete.',
        },
        {
          title: 'Engineered Web Sleeve Opening (Engineer Approved)',
          disciplineOwner: 'Structural Engineer Review',
          impactSummary: `Evaluate reinforced sleeve opening near mid-span neutral axis of "${clash.structElementName}" if headroom cannot be reduced.`,
          tradeoffs: 'Requires shear/flexural capacity recalculation and stiffener plate detailing before approval.',
        },
      ],
      engineeringConsiderations: `Do not notch beam flanges or cut unapproved web openings in "${clash.structElementName}". Check soffit clearance and deflection limits along the span.`,
      safetyNotice,
      solutionSource: 'fallback',
    };
  }

  // 3. Beam vs Wall / Door / Window / Ceiling
  if (sType.includes('BEAM')) {
    return {
      recommendation: `Adjust the head height or alignment of architectural element "${clash.archElementName}" (${clash.archElementType}) on ${clash.archStorey} at ${loc} so it clears structural beam "${clash.structElementName}" (overlap ${dims}), keeping the primary beam section intact.`,
      alternatives: [
        {
          title: 'Adjust Architectural Opening / Head Height',
          disciplineOwner: 'Architectural',
          impactSummary: `Lower the top elevation or header of "${clash.archElementName}" below the soffit of "${clash.structElementName}" plus deflection tolerance.`,
          tradeoffs: 'Preserves full beam flexural stiffness; verify minimum door/window egress or daylight clearance.',
        },
        {
          title: 'Deflection-Head Track Detail',
          disciplineOwner: 'Architectural & Structural',
          impactSummary: `Terminate "${clash.archElementName}" with a slip-track deflection joint beneath beam "${clash.structElementName}".`,
          tradeoffs: 'Eliminates unintended load transfer into partition/glazing while preserving acoustic and fire separation.',
        },
      ],
      engineeringConsiderations: `Ensure architectural partitions or curtain-wall mullions do not receive vertical gravity load from "${clash.structElementName}" under live-load deflection. Maintain fire-stopping at beam soffit.`,
      safetyNotice,
      solutionSource: 'fallback',
    };
  }

  // 4. Column vs Door / Window / Stair / Slab / Space
  if (sType.includes('COLUMN')) {
    return {
      recommendation: `Adjust the placement or framing width of architectural element "${clash.archElementName}" on ${clash.archStorey} at ${loc} to clear structural column "${clash.structElementName}" (overlap ${dims}). Do not modify column geometry without structural engineer sign-off.`,
      alternatives: [
        {
          title: 'Shift Architectural Opening / Layout Clear of Column',
          disciplineOwner: 'Architectural',
          impactSummary: `Reposition "${clash.archElementName}" horizontally outside column "${clash.structElementName}" footprint.`,
          tradeoffs: 'Maintains continuous column vertical load path and egress width compliance.',
        },
        {
          title: 'Engineer-Reviewed Column Framing Coordination',
          disciplineOwner: 'Structural Engineer Review',
          impactSummary: `If architectural clearance cannot move, request formal structural engineer study for transfer framing or column offset.`,
          tradeoffs: 'Significant structural redesign impact requiring full foundation and lateral frame re-analysis.',
        },
      ],
      engineeringConsiderations: `Preserve axial load continuity and minimum egress clearances around "${clash.structElementName}" (${structElement?.material || 'Structural'}).`,
      safetyNotice,
      solutionSource: 'fallback',
    };
  }

  // 5. Generic Structural (Slab / Footing / Member) vs Architectural template
  return {
    recommendation: `Coordinate architectural element "${clash.archElementName}" (${clash.archElementType}) against structural element "${clash.structElementName}" (${clash.structElementType}) on ${clash.structStorey} at ${loc} (overlap ${dims}). Prioritize non-structural architectural adjustment unless a structural modification is formally approved by the Structural Engineer of Record.`,
    alternatives: [
      {
        title: 'Adjust Architectural Geometry / Elevation',
        disciplineOwner: 'Architectural',
        impactSummary: `Modify "${clash.archElementName}" bounds (${archElement ? `${archElement.length}x${archElement.width}x${archElement.height}m` : 'model envelope'}) to clear "${clash.structElementName}".`,
        tradeoffs: 'Fastest coordination path with zero disruption to structural capacity.',
      },
      {
        title: 'Formal Structural Modification Request (RFI)',
        disciplineOwner: 'Structural Engineer Review',
        impactSummary: `Submit RFI with overlap coordinates ${loc} for structural engineer evaluation of recess, curb, or localized framing revision.`,
        tradeoffs: 'Requires structural calculation review and drawing revision before construction.',
      },
    ],
    engineeringConsiderations: `Verify load transfer, waterproofing, acoustic/fire continuity, and construction tolerances at ${loc} before resolving clash status.`,
    safetyNotice,
    solutionSource: 'fallback',
  };
}

async function callGeminiClashModel(
  ai: GoogleGenAI,
  model: string,
  prompt: string,
  useLowThinking: boolean,
): Promise<Omit<AiClashAnalysisOutput, 'solutionSource'>> {
  const response = await ai.models.generateContent({
    model,
    contents: prompt,
    config: {
      systemInstruction:
        'You are a senior BIM Coordination & Structural-Architectural Engineering Reviewer. Never invent element IDs, dimensions, or properties not provided in the prompt. Never recommend automatically removing columns or reducing load-bearing members without qualified structural engineer approval.',
      ...(useLowThinking ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
      responseMimeType: 'application/json',
      responseSchema: CLASH_RESPONSE_SCHEMA,
    },
  });

  const parsed = JSON.parse((response.text || '{}').trim()) as Omit<
    AiClashAnalysisOutput,
    'solutionSource'
  >;
  if (!parsed.recommendation || !Array.isArray(parsed.alternatives)) {
    throw new Error('Incomplete structured clash response from model.');
  }
  return parsed;
}

export async function analyzeClashWithGemini(
  clash: CoordinationClash,
  archElement: BimElement | undefined,
  structElement: BimElement | undefined,
): Promise<AiClashAnalysisOutput> {
  const prompt = `Analyze this real BIM coordination clash between an Architectural element and a Structural element.

Clash Record:
- Clash Code: ${clash.clashCode}
- Severity: ${clash.severity}
- Coordinates (X, Y-height, Z in meters): [${clash.location.join(', ')}]
- Overlap Dimensions (m): [${clash.overlapDimensions.join(', ')}]
- Overlap Volume (m3): ${clash.overlapVolume}

Architectural Element:
- Name / Tag: ${clash.archElementName} (${clash.archGlobalId})
- IFC Type: ${clash.archElementType}
- Storey: ${clash.archStorey}
- Material: ${archElement?.material || 'Unspecified'}
- Dimensions (L x W x H m): ${archElement ? `${archElement.length} x ${archElement.width} x ${archElement.height}` : 'Unknown'}
- Properties: ${archElement ? JSON.stringify(archElement.properties) : '{}'}

Structural Element:
- Name / Tag: ${clash.structElementName} (${clash.structGlobalId})
- IFC Type: ${clash.structElementType}
- Storey: ${clash.structStorey}
- Material: ${structElement?.material || 'Unspecified'}
- Dimensions (L x W x H m): ${structElement ? `${structElement.length} x ${structElement.width} x ${structElement.height}` : 'Unknown'}
- Properties: ${structElement ? JSON.stringify(structElement.properties) : '{}'}

Provide:
1. Primary practical engineering & architectural coordination recommendation referencing ONLY the actual elements above.
2. 2–3 distinct alternative solutions with discipline owner, impact summary, and tradeoffs.
3. Engineering considerations (load path, deflection, fire rating, egress clearance, constructability).
4. Mandatory safety notice stating that structural member changes require qualified structural engineer review and approval.`;

  let ai: GoogleGenAI;
  try {
    ai = getGeminiClient();
  } catch {
    return buildRuleBasedClashSolution(clash, archElement, structElement);
  }

  // 1. Primary model ('gemini-4-hydrogen') with up to 3 retries (1s, 2s, 4s) on 503/UNAVAILABLE
  const retryDelaysMs = [1000, 2000, 4000];
  for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
    try {
      const out = await callGeminiClashModel(ai, 'gemini-4-hydrogen', prompt, true);
      return { ...out, solutionSource: 'gemini' };
    } catch (err) {
      const is503 = isServiceUnavailableError(err);
      if (is503 && attempt < retryDelaysMs.length) {
        await sleep(retryDelaysMs[attempt]);
        continue;
      }
      // Break out to lighter model fallback
      break;
    }
  }

  // 2. Retry once with lighter Gemini model (Gemini 3.1 Flash-Lite)
  try {
    const liteOut = await callGeminiClashModel(ai, 'gemini-3.1-flash-lite', prompt, false);
    return { ...liteOut, solutionSource: 'gemini-lite' };
  } catch {
    // 3. Rule-based template fallback if Flash-Lite also fails
    return buildRuleBasedClashSolution(clash, archElement, structElement);
  }
}
