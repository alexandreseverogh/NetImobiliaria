/**
 * FASE 18.2 — Demand Radar Service (por segmento)
 * Fusão endógeno (campanhas) × exógeno (Google Trends) → quadrante, POR SEGMENTO.
 * Vértices = ângulos do segmento (segment_angle_terms). ZERO MOCK, ZERO HARDCODE.
 */

import pool from '@/lib/database/connection';
import {
  getSegmentAngles,
  getActiveSegmentsForScope,
  type ScopeSegment,
} from './segmentTaxonomyService';

const S = 'campanhasmarketingdigital';

export type Quadrant = 'oceano-azul' | 'saturado' | 'vigiar' | 'ponto-morto';

export interface RadarRegion { geoCode: string; geoName: string; score: number }

export interface RadarAngle {
  angle:           string;          // angle_slug
  label:           string;
  endogenous:      number;          // 0-100 (sempre calculável; 0 = sem campanha)
  exogenous:       number | null;   // 0-100 (null = sem dado Trends)
  quadrant:        Quadrant | null;
  spend?:          number;
  exogenousSource: 'db' | 'unavailable';
  /** Fase 7 — dimensão geográfica real (por estado, BR), vazio quando o cron ainda não
   *  capturou região pra esse ângulo (nunca inventado). */
  topRegions?:     RadarRegion[];
}

export interface SegmentRadar {
  segmentId:             string;
  segmentName:           string;
  colorTheme:            string | null;
  angles:                RadarAngle[];
  hasTrendsData:         boolean;
  exogenousAvailability: number;     // quantos ângulos têm exógeno
  totalAngles:           number;
  summary: {
    oceanosAzuis: string[];
    saturados:    string[];
    vigiar:       string[];
    pontosMortos: string[];
    semDados:     string[];
  };
}

export interface DemandRadarBySegment {
  segments:    SegmentRadar[];
  generatedAt: string;
  periodDays:  number;
}

const HIGH_THRESHOLD = 50;

function classifyQuadrant(endogenous: number, exogenous: number | null): Quadrant | null {
  if (exogenous === null) return null;
  const endHigh = endogenous >= HIGH_THRESHOLD;
  const exoHigh = exogenous >= HIGH_THRESHOLD;
  if (!endHigh && exoHigh)  return 'oceano-azul';
  if (endHigh  && exoHigh)  return 'saturado';
  if (endHigh  && !exoHigh) return 'vigiar';
  return 'ponto-morto';
}

/**
 * Spend por declared_angle das campanhas de um segmento (tenant+segmento+período),
 * normalizado 0-100 pelo maior share. Usa declared_angle (ângulo autoritativo).
 */
async function getSegmentEndogenous(
  tenantId: string,
  segmentId: string,
  periodDays: number,
  clientId?: string | null,
): Promise<Map<string, { score: number; spend: number }>> {
  const result = new Map<string, { score: number; spend: number }>();
  const clientFilter = clientId && clientId !== 'own' && clientId !== 'all' ? clientId : null;

  // Ângulo efetivo = declared_angle ?? ângulo Vision mais recente ?? 'unknown' (mesmo critério do
  // painel de ângulos em angleInsightsService), para campanhas sem ângulo declarado entrarem no radar.
  const { rows } = await pool.query(
    `SELECT COALESCE(c.declared_angle, latest_vision.angle, 'unknown') AS angle,
            COALESCE(SUM(i.spend), 0)                                  AS spend,
            COUNT(DISTINCT c.id)                                       AS campaigns
     FROM ${S}."Campaign" c
     LEFT JOIN public.clientes cl ON cl.uuid = c.client_id
     LEFT JOIN public.tenants  t  ON t.id    = c.tenant_id
     LEFT JOIN (
       SELECT DISTINCT ON (ca.campaign_id)
         ca.campaign_id,
         cra.angle
       FROM ${S}."CreativeAsset" ca
       JOIN ${S}."CreativeAnalysis" cra ON cra.asset_id = ca.id
       WHERE cra.angle IS NOT NULL
         AND ca.tenant_id = $1::uuid
       ORDER BY ca.campaign_id, cra.analyzed_at DESC
     ) latest_vision ON latest_vision.campaign_id = c.id
     LEFT JOIN ${S}."Insight"  i
       ON i."campaignId" = c.id AND i.date >= NOW() - ($2 * INTERVAL '1 day')
     WHERE c.tenant_id = $1::uuid
       AND ( cl.segment_id = $3::uuid OR (c.client_id IS NULL AND t.segment_id = $3::uuid) )
       AND ($4::uuid IS NULL OR c.client_id = $4::uuid)
     GROUP BY 1`,
    [tenantId, periodDays, segmentId, clientFilter],
  );

  if (rows.length === 0) return result;

  const spendByAngle = new Map<string, number>();
  const campByAngle  = new Map<string, number>();
  let totalSpend = 0;
  for (const r of rows) {
    const sp = Number(r.spend) || 0;
    spendByAngle.set(r.angle, sp);
    campByAngle.set(r.angle, Number(r.campaigns) || 0);
    totalSpend += sp;
  }

  if (totalSpend === 0) {
    // Sem spend: usa share por contagem de campanhas
    const totalCamp = Array.from(campByAngle.values()).reduce((a, b) => a + b, 0) || 1;
    Array.from(campByAngle.entries()).forEach(([angle, camp]) => {
      result.set(angle, { score: Math.round((camp / totalCamp) * 100), spend: 0 });
    });
  } else {
    const maxSpend = Math.max(...Array.from(spendByAngle.values())) || 1;
    Array.from(spendByAngle.entries()).forEach(([angle, spend]) => {
      result.set(angle, { score: Math.round((spend / maxSpend) * 100), spend });
    });
  }
  return result;
}

/**
 * Exógeno mais recente por ângulo de um segmento (de exogenous_signals). SEMPRE geo='BR' —
 * desde a Fase 7, a mesma tabela também guarda linhas por estado (geo='BR-SP' etc); sem esse
 * filtro, `DISTINCT ON` poderia pegar o score de uma região qualquer em vez do nacional.
 */
async function getSegmentExogenous(segmentId: string): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  try {
    const { rows } = await pool.query(
      `SELECT DISTINCT ON (angle) angle, score
       FROM ${S}.exogenous_signals
       WHERE segment_id = $1::uuid AND geo = 'BR'
       ORDER BY angle, signal_date DESC`,
      [segmentId],
    );
    for (const r of rows) map.set(r.angle, Number(r.score));
  } catch {
    /* non-fatal */
  }
  return map;
}

/**
 * Fase 7 — top regiões reais (por estado, BR) mais recentes por ângulo de um segmento.
 * Lê só o que o cron já persistiu — nunca chama a API do Google num caminho de leitura.
 */
async function getSegmentTopRegions(segmentId: string): Promise<Map<string, RadarRegion[]>> {
  const map = new Map<string, RadarRegion[]>();
  try {
    const { rows } = await pool.query(
      `WITH latest AS (
         SELECT angle, MAX(signal_date) AS max_date
         FROM ${S}.exogenous_signals
         WHERE segment_id = $1::uuid AND geo <> 'BR'
         GROUP BY angle
       )
       SELECT es.angle, es.geo, es.score, es.raw_values->>'geoName' AS geo_name
       FROM ${S}.exogenous_signals es
       JOIN latest l ON l.angle = es.angle AND l.max_date = es.signal_date
       WHERE es.segment_id = $1::uuid AND es.geo <> 'BR'
       ORDER BY es.angle, es.score DESC`,
      [segmentId],
    );
    for (const r of rows) {
      const list = map.get(r.angle) ?? [];
      if (list.length < 3) {
        list.push({ geoCode: r.geo, geoName: r.geo_name ?? r.geo, score: Number(r.score) });
        map.set(r.angle, list);
      }
    }
  } catch {
    /* non-fatal — mesma disciplina do exógeno nacional: sem dado ainda, nunca inventa */
  }
  return map;
}

async function computeOneSegmentRadar(
  seg: ScopeSegment,
  tenantId: string,
  periodDays: number,
  clientId?: string | null,
): Promise<SegmentRadar> {
  const [angles, endoMap, exoMap, regionsMap] = await Promise.all([
    getSegmentAngles(seg.id),
    getSegmentEndogenous(tenantId, seg.id, periodDays, clientId),
    getSegmentExogenous(seg.id),
    getSegmentTopRegions(seg.id),
  ]);

  const radarAngles: RadarAngle[] = angles.map(a => {
    const endo = endoMap.get(a.slug);
    const endogenous = endo?.score ?? 0;
    const exogenous = exoMap.has(a.slug) ? exoMap.get(a.slug)! : null;
    const topRegions = regionsMap.get(a.slug);
    return {
      angle: a.slug,
      label: a.label,
      endogenous,
      exogenous,
      quadrant: classifyQuadrant(endogenous, exogenous),
      spend: endo?.spend,
      exogenousSource: exogenous !== null ? 'db' : 'unavailable',
      ...(topRegions && topRegions.length > 0 ? { topRegions } : {}),
    };
  });

  const exogenousAvailability = radarAngles.filter(a => a.exogenous !== null).length;

  return {
    segmentId:   seg.id,
    segmentName: seg.name,
    colorTheme:  seg.colorTheme,
    angles:      radarAngles,
    hasTrendsData: exogenousAvailability > 0,
    exogenousAvailability,
    totalAngles: radarAngles.length,
    summary: {
      oceanosAzuis: radarAngles.filter(a => a.quadrant === 'oceano-azul').map(a => a.angle),
      saturados:    radarAngles.filter(a => a.quadrant === 'saturado').map(a => a.angle),
      vigiar:       radarAngles.filter(a => a.quadrant === 'vigiar').map(a => a.angle),
      pontosMortos: radarAngles.filter(a => a.quadrant === 'ponto-morto').map(a => a.angle),
      semDados:     radarAngles.filter(a => a.exogenous === null).map(a => a.angle),
    },
  };
}

/**
 * Radar de Demanda por segmento. Um bloco por segmento no escopo.
 */
export async function computeDemandRadarBySegment(
  periodDays = 30,
  tenantId?: string,
  clientId?: string | null,
  segmentId?: string | null,   // quando fornecido, retorna APENAS este segmento
): Promise<DemandRadarBySegment> {
  if (!tenantId) {
    return { segments: [], generatedAt: new Date().toISOString(), periodDays };
  }

  let segments = await getActiveSegmentsForScope(tenantId, clientId);

  // Isolamento: se segmentId foi informado, restringir a esse segmento apenas
  if (segmentId) {
    segments = segments.filter(s => s.id === segmentId);
  }

  const radars = await Promise.all(
    segments.map(seg => computeOneSegmentRadar(seg, tenantId, periodDays, clientId)),
  );

  return {
    segments: radars,
    generatedAt: new Date().toISOString(),
    periodDays,
  };
}
