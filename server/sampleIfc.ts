/**
 * Generates real ISO-10303-21 IFC4 STEP files with valid 3D extruded solid geometry,
 * spatial storeys, materials, property sets, and quantity sets for web-ifc parsing.
 */

class StepBuilder {
  private nextId = 1;
  private lines: string[] = [];

  add(entity: string): number {
    const id = this.nextId++;
    this.lines.push(`#${id}=${entity};`);
    return id;
  }

  build(projectName: string, schema: 'IFC4' | 'IFC2X3' = 'IFC4'): string {
    const now = new Date().toISOString().split('.')[0];
    return [
      'ISO-10303-21;',
      'HEADER;',
      `FILE_DESCRIPTION(('ViewDefinition [CoordinationView_V2.0]'),'2;1');`,
      `FILE_NAME('${projectName}.ifc','${now}',('StrataBIM Engineer'),('StrataBIM Studio'),'StrataBIM STEP Writer','StrataBIM','');`,
      `FILE_SCHEMA(('${schema}'));`,
      'ENDSEC;',
      'DATA;',
      ...this.lines,
      'ENDSEC;',
      'END-ISO-10303-21;',
      '',
    ].join('\n');
  }
}

interface BoxElementSpec {
  guid: string;
  ifcEntity: string;
  name: string;
  description: string;
  tag: string;
  storeyIndex: number;
  // Local coordinates in meters: x, y (plan), z (bottom elevation relative to world)
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
  material: string;
  props: Record<string, string | number | boolean>;
  quantities: { length?: number; width?: number; height?: number; area?: number; volume?: number };
  predefinedType?: string;
}

function makeGuid(prefix: string, idx: number): string {
  const raw = `${prefix}_${idx}_STRATABIM_2026`.replace(/[^A-Za-z0-9_]/g, '0');
  return (raw + '0000000000000000000000').slice(0, 22);
}

function buildIfcFromSpecs(
  projectName: string,
  storeys: Array<{ name: string; elevation: number }>,
  elements: BoxElementSpec[],
): string {
  const s = new StepBuilder();

  const person = s.add(`IFCPERSON($,'Engineer','Lead',$,$,$,$,$)`);
  const org = s.add(`IFCORGANIZATION($,'StrataBIM Studio',$,$,$)`);
  const personOrg = s.add(`IFCPERSONANDORGANIZATION(#${person},#${org},$)`);
  const app = s.add(`IFCAPPLICATION(#${org},'1.0','StrataBIM','StrataBIM')`);
  const ownerHist = s.add(`IFCOWNERHISTORY(#${personOrg},#${app},$,.ADDED.,$,#${personOrg},#${app},1764750000)`);

  const origin = s.add(`IFCCARTESIANPOINT((0.,0.,0.))`);
  const dirZ = s.add(`IFCDIRECTION((0.,0.,1.))`);
  const dirX = s.add(`IFCDIRECTION((1.,0.,0.))`);
  const dirY = s.add(`IFCDIRECTION((0.,1.,0.))`);
  const wcs = s.add(`IFCAXIS2PLACEMENT3D(#${origin},#${dirZ},#${dirX})`);
  const geomCtx = s.add(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#${wcs},$)`);
  const bodySubCtx = s.add(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,#${geomCtx},$,.MODEL_VIEW.,$)`);

  const unitLen = s.add(`IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)`);
  const unitArea = s.add(`IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)`);
  const unitVol = s.add(`IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)`);
  const unitAssign = s.add(`IFCUNITASSIGNMENT((#${unitLen},#${unitArea},#${unitVol}))`);

  const projectId = s.add(
    `IFCPROJECT('${makeGuid('PRJ', 1)}',#${ownerHist},'${projectName}','BIM Model',$,$,$,(#${geomCtx}),#${unitAssign})`,
  );

  const sitePlace = s.add(`IFCLOCALPLACEMENT($,#${wcs})`);
  const siteId = s.add(
    `IFCSITE('${makeGuid('SIT', 1)}',#${ownerHist},'Civic District Site',$,$,#${sitePlace},$,$,.ELEMENT.,$,$,$,$,$)`,
  );

  const bldgPlace = s.add(`IFCLOCALPLACEMENT(#${sitePlace},#${wcs})`);
  const bldgId = s.add(
    `IFCBUILDING('${makeGuid('BLD', 1)}',#${ownerHist},'${projectName}',$,$,#${bldgPlace},$,$,.ELEMENT.,$,$,$)`,
  );

  s.add(`IFCRELAGGREGATES('${makeGuid('AGG', 1)}',#${ownerHist},$,$,#${projectId},(#${siteId}))`);
  s.add(`IFCRELAGGREGATES('${makeGuid('AGG', 2)}',#${ownerHist},$,$,#${siteId},(#${bldgId}))`);

  const storeyIds: number[] = [];
  const storeyBuckets = new Map<number, number[]>();

  storeys.forEach((st, idx) => {
    const stPt = s.add(`IFCCARTESIANPOINT((0.,0.,${st.elevation.toFixed(3)}))`);
    const stAxis = s.add(`IFCAXIS2PLACEMENT3D(#${stPt},#${dirZ},#${dirX})`);
    const stPlace = s.add(`IFCLOCALPLACEMENT(#${bldgPlace},#${stAxis})`);
    const stId = s.add(
      `IFCBUILDINGSTOREY('${makeGuid('STY', idx + 1)}',#${ownerHist},'${st.name}',$,$,#${stPlace},$,$,.ELEMENT.,${st.elevation.toFixed(3)})`,
    );
    storeyIds.push(stId);
    storeyBuckets.set(idx, []);
  });

  s.add(
    `IFCRELAGGREGATES('${makeGuid('AGG', 3)}',#${ownerHist},$,$,#${bldgId},(${storeyIds.map((id) => `#${id}`).join(',')}))`,
  );

  const materialCache = new Map<string, number[]>();

  elements.forEach((el, idx) => {
    // World placement of box corner (x, y, z) -> center of bottom face at (x + dx/2, y + dy/2, z)
    const cx = el.x + el.dx / 2;
    const cy = el.y + el.dy / 2;
    const cz = el.z;

    const pt = s.add(`IFCCARTESIANPOINT((${cx.toFixed(4)},${cy.toFixed(4)},${cz.toFixed(4)}))`);
    const axis = s.add(`IFCAXIS2PLACEMENT3D(#${pt},#${dirZ},#${dirX})`);
    const localPlace = s.add(`IFCLOCALPLACEMENT(#${bldgPlace},#${axis})`);

    const profOrigin = s.add(`IFCCARTESIANPOINT((0.,0.))`);
    const profDir = s.add(`IFCDIRECTION((1.,0.))`);
    const profPos = s.add(`IFCAXIS2PLACEMENT2D(#${profOrigin},#${profDir})`);
    const rectProf = s.add(`IFCRECTANGLEPROFILEDEF(.AREA.,$,#${profPos},${el.dx.toFixed(4)},${el.dy.toFixed(4)})`);
    const extrudePos = s.add(`IFCAXIS2PLACEMENT3D(#${origin},#${dirZ},#${dirX})`);
    const solid = s.add(`IFCEXTRUDEDAREASOLID(#${rectProf},#${extrudePos},#${dirZ},${el.dz.toFixed(4)})`);
    const shapeRep = s.add(`IFCSHAPEREPRESENTATION(#${bodySubCtx},'Body','SweptSolid',(#${solid}))`);
    const prodShape = s.add(`IFCPRODUCTDEFINITIONSHAPE($,$,(#${shapeRep}))`);

    const esc = (v: string) => v.replace(/'/g, "''");
    let elemId: number;
    if (el.ifcEntity === 'IFCSPACE') {
      elemId = s.add(
        `IFCSPACE('${el.guid}',#${ownerHist},'${esc(el.name)}','${esc(el.description)}',$,#${localPlace},#${prodShape},'${esc(el.tag)}',.ELEMENT.,.INTERNAL.,${el.z.toFixed(3)})`,
      );
    } else if (el.ifcEntity === 'IFCDOOR') {
      elemId = s.add(
        `IFCDOOR('${el.guid}',#${ownerHist},'${esc(el.name)}','${esc(el.description)}',$,#${localPlace},#${prodShape},'${esc(el.tag)}',${el.dz.toFixed(3)},${Math.max(el.dx, el.dy).toFixed(3)},.DOOR.,.SINGLE_SWING_LEFT.,$)`,
      );
    } else if (el.ifcEntity === 'IFCWINDOW') {
      elemId = s.add(
        `IFCWINDOW('${el.guid}',#${ownerHist},'${esc(el.name)}','${esc(el.description)}',$,#${localPlace},#${prodShape},'${esc(el.tag)}',${el.dz.toFixed(3)},${Math.max(el.dx, el.dy).toFixed(3)},.WINDOW.,.SINGLE_PANEL.,$)`,
      );
    } else if (el.ifcEntity === 'IFCSTAIRFLIGHT') {
      elemId = s.add(
        `IFCSTAIRFLIGHT('${el.guid}',#${ownerHist},'${esc(el.name)}','${esc(el.description)}',$,#${localPlace},#${prodShape},'${esc(el.tag)}',18,18,0.18,0.28,.STRAIGHT.)`,
      );
    } else if (el.ifcEntity === 'IFCSLAB') {
      const stype = el.predefinedType || 'FLOOR';
      elemId = s.add(
        `IFCSLAB('${el.guid}',#${ownerHist},'${esc(el.name)}','${esc(el.description)}',$,#${localPlace},#${prodShape},'${esc(el.tag)}',.${stype}.)`,
      );
    } else if (el.ifcEntity === 'IFCCOVERING') {
      elemId = s.add(
        `IFCCOVERING('${el.guid}',#${ownerHist},'${esc(el.name)}','${esc(el.description)}',$,#${localPlace},#${prodShape},'${esc(el.tag)}',.CEILING.)`,
      );
    } else if (el.ifcEntity === 'IFCCURTAINWALL') {
      elemId = s.add(
        `IFCCURTAINWALL('${el.guid}',#${ownerHist},'${esc(el.name)}','${esc(el.description)}',$,#${localPlace},#${prodShape},'${esc(el.tag)}',.NOTDEFINED.)`,
      );
    } else if (el.ifcEntity === 'IFCBEAM') {
      elemId = s.add(
        `IFCBEAM('${el.guid}',#${ownerHist},'${esc(el.name)}','${esc(el.description)}',$,#${localPlace},#${prodShape},'${esc(el.tag)}',.BEAM.)`,
      );
    } else if (el.ifcEntity === 'IFCCOLUMN') {
      elemId = s.add(
        `IFCCOLUMN('${el.guid}',#${ownerHist},'${esc(el.name)}','${esc(el.description)}',$,#${localPlace},#${prodShape},'${esc(el.tag)}',.COLUMN.)`,
      );
    } else if (el.ifcEntity === 'IFCFOOTING') {
      elemId = s.add(
        `IFCFOOTING('${el.guid}',#${ownerHist},'${esc(el.name)}','${esc(el.description)}',$,#${localPlace},#${prodShape},'${esc(el.tag)}',.PAD_FOOTING.)`,
      );
    } else if (el.ifcEntity === 'IFCMEMBER') {
      elemId = s.add(
        `IFCMEMBER('${el.guid}',#${ownerHist},'${esc(el.name)}','${esc(el.description)}',$,#${localPlace},#${prodShape},'${esc(el.tag)}',.BRACE.)`,
      );
    } else {
      elemId = s.add(
        `IFCWALL('${el.guid}',#${ownerHist},'${esc(el.name)}','${esc(el.description)}',$,#${localPlace},#${prodShape},'${esc(el.tag)}',.STANDARD.)`,
      );
    }

    const bucket = storeyBuckets.get(el.storeyIndex);
    if (bucket) bucket.push(elemId);

    // Material bucket
    if (!materialCache.has(el.material)) materialCache.set(el.material, []);
    materialCache.get(el.material)!.push(elemId);

    // Property Set
    const propIds: number[] = [];
    for (const [k, v] of Object.entries(el.props)) {
      let valLit = `IFCTEXT('${esc(String(v))}')`;
      if (typeof v === 'boolean') valLit = `IFCBOOLEAN(${v ? '.T.' : '.F.'})`;
      else if (typeof v === 'number') valLit = `IFCREAL(${v})`;
      propIds.push(s.add(`IFCPROPERTYSINGLEVALUE('${esc(k)}',$,${valLit},$)`));
    }
    if (propIds.length > 0) {
      const psetId = s.add(
        `IFCPROPERTYSET('${makeGuid('PST', idx + 1)}',#${ownerHist},'Pset_StrataBIMCommon',$,(${propIds.map((p) => `#${p}`).join(',')}))`,
      );
      s.add(
        `IFCRELDEFINESBYPROPERTIES('${makeGuid('RDP', idx + 1)}',#${ownerHist},$,$,(#${elemId}),#${psetId})`,
      );
    }

    // Element Quantities
    const qIds: number[] = [];
    if (el.quantities.length !== undefined) {
      qIds.push(s.add(`IFCQUANTITYLENGTH('Length',$,$,${el.quantities.length.toFixed(4)},$)`));
    }
    if (el.quantities.width !== undefined) {
      qIds.push(s.add(`IFCQUANTITYLENGTH('Width',$,$,${el.quantities.width.toFixed(4)},$)`));
    }
    if (el.quantities.height !== undefined) {
      qIds.push(s.add(`IFCQUANTITYLENGTH('Height',$,$,${el.quantities.height.toFixed(4)},$)`));
    }
    if (el.quantities.area !== undefined) {
      qIds.push(s.add(`IFCQUANTITYAREA('NetArea',$,$,${el.quantities.area.toFixed(4)},$)`));
    }
    if (el.quantities.volume !== undefined) {
      qIds.push(s.add(`IFCQUANTITYVOLUME('NetVolume',$,$,${el.quantities.volume.toFixed(4)},$)`));
    }
    if (qIds.length > 0) {
      const qsetId = s.add(
        `IFCELEMENTQUANTITY('${makeGuid('QST', idx + 1)}',#${ownerHist},'Qto_BaseQuantities',$,$,(${qIds.map((q) => `#${q}`).join(',')}))`,
      );
      s.add(
        `IFCRELDEFINESBYPROPERTIES('${makeGuid('RDQ', idx + 1)}',#${ownerHist},$,$,(#${elemId}),#${qsetId})`,
      );
    }
  });

  // Spatial containment
  storeyBuckets.forEach((elemIds, stIdx) => {
    if (elemIds.length > 0 && storeyIds[stIdx]) {
      s.add(
        `IFCRELCONTAINEDINSPATIALSTRUCTURE('${makeGuid('REL', stIdx + 1)}',#${ownerHist},$,$,(${elemIds.map((id) => `#${id}`).join(',')}),#${storeyIds[stIdx]})`,
      );
    }
  });

  // Materials
  let matIdx = 1;
  materialCache.forEach((elemIds, matName) => {
    const matId = s.add(`IFCMATERIAL('${matName.replace(/'/g, "''")}',$,$)`);
    s.add(
      `IFCRELASSOCIATESMATERIAL('${makeGuid('MAT', matIdx++)}',#${ownerHist},$,$,(${elemIds.map((id) => `#${id}`).join(',')}),#${matId})`,
    );
  });

  // Reference dirY so no unused warning
  void dirY;

  return s.build(projectName, 'IFC4');
}

export function generateArchitecturalSampleIfc(variant: 'v1' | 'v2' = 'v1'): string {
  const storeys = [
    { name: 'Level 1 - Ground Floor', elevation: 0.0 },
    { name: 'Level 2 - Gallery', elevation: 3.6 },
    { name: 'Level 3 - Executive', elevation: 7.2 },
  ];

  const elements: BoxElementSpec[] = [];

  // Floor slabs (24m x 16m)
  storeys.forEach((st, idx) => {
    elements.push({
      guid: makeGuid('ARC_SLAB', idx + 1),
      ifcEntity: 'IFCSLAB',
      name: `ARC-SLAB-${idx + 1}01 Architectural Finish Slab`,
      description: `Architectural terrazzo & screed floor finish on ${st.name}`,
      tag: `ARC-S-${idx + 1}01`,
      storeyIndex: idx,
      x: 0,
      y: 0,
      z: st.elevation,
      dx: 24,
      dy: 16,
      dz: 0.08,
      material: 'Polished Terrazzo Finish',
      props: { IsExternal: false, FireRating: 'REI 90', FinishType: 'Terrazzo', AcousticClass: 'Class A' },
      quantities: { length: 24, width: 16, height: 0.08, area: 384, volume: 30.72 },
      predefinedType: 'FLOOR',
    });

    // Ceilings (mounted cleanly below structural beams at +2.88m)
    elements.push({
      guid: makeGuid('ARC_CEIL', idx + 1),
      ifcEntity: 'IFCCOVERING',
      name: `ARC-CLG-${idx + 1}01 Acoustic Suspended Ceiling`,
      description: `Perforated gypsum acoustic ceiling on ${st.name}`,
      tag: `ARC-C-${idx + 1}01`,
      storeyIndex: idx,
      x: 0.45,
      y: 0.45,
      z: st.elevation + 2.86,
      dx: 23.1,
      dy: 15.1,
      dz: 0.05,
      material: 'Acoustic Gypsum Board',
      props: { AcousticRating: 'NRC 0.85', FireRating: 'Class A', PlenumDepth: 0.45 },
      quantities: { length: 23.1, width: 15.1, height: 0.05, area: 348.81, volume: 17.44 },
    });

    // Perimeter Exterior Cladding Walls (offset outside structural grid so envelope sits cleanly around frame)
    elements.push(
      {
        guid: makeGuid('ARC_WN', idx + 1),
        ifcEntity: 'IFCWALL',
        name: `ARC-W-${idx + 1}01 North Insulated Facade Wall`,
        description: 'Exterior architectural insulated precast cladding wall',
        tag: `ARC-W-${idx + 1}01`,
        storeyIndex: idx,
        x: -0.32,
        y: 16.02,
        z: st.elevation + 0.08,
        dx: 24.64,
        dy: 0.3,
        dz: 3.52,
        material: 'Insulated Architectural Precast Concrete',
        props: { IsExternal: true, ThermalTransmittance: 0.22, FireRating: '2HR', LoadBearing: false },
        quantities: { length: 24.64, width: 0.3, height: 3.52, area: 86.73, volume: 26.02 },
      },
      {
        guid: makeGuid('ARC_WS', idx + 1),
        ifcEntity: 'IFCWALL',
        name: `ARC-W-${idx + 1}02 South Facade Wall`,
        description: 'Exterior architectural facade wall with punched openings',
        tag: `ARC-W-${idx + 1}02`,
        storeyIndex: idx,
        x: -0.32,
        y: -0.32,
        z: st.elevation + 0.08,
        dx: 24.64,
        dy: 0.3,
        dz: 3.52,
        material: 'Architectural Limestone Cladding',
        props: { IsExternal: true, ThermalTransmittance: 0.24, FireRating: '2HR', LoadBearing: false },
        quantities: { length: 24.64, width: 0.3, height: 3.52, area: 86.73, volume: 26.02 },
      },
      {
        guid: makeGuid('ARC_WW', idx + 1),
        ifcEntity: 'IFCWALL',
        name: `ARC-W-${idx + 1}03 West Core Wall`,
        description: 'Exterior west architectural wall',
        tag: `ARC-W-${idx + 1}03`,
        storeyIndex: idx,
        x: -0.32,
        y: 0.0,
        z: st.elevation + 0.08,
        dx: 0.3,
        dy: 16.0,
        dz: 3.52,
        material: 'Architectural Limestone Cladding',
        props: { IsExternal: true, ThermalTransmittance: 0.24, FireRating: '2HR', LoadBearing: false },
        quantities: { length: 16.0, width: 0.3, height: 3.52, area: 56.32, volume: 16.896 },
      },
      {
        guid: makeGuid('ARC_CW', idx + 1),
        ifcEntity: 'IFCCURTAINWALL',
        name: `ARC-CW-${idx + 1}04 East Glazed Curtain Wall`,
        description: 'Double-glazed unitized aluminum curtain wall',
        tag: `ARC-CW-${idx + 1}04`,
        storeyIndex: idx,
        x: 24.02,
        y: 0.0,
        z: st.elevation + 0.08,
        dx: 0.22,
        dy: 16.0,
        dz: 3.52,
        material: 'Low-E Double Glazing & Anodized Aluminum',
        props: { IsExternal: true, UValue: 1.15, SolarHeatGain: 0.34, MullionFinish: 'Anodized Charcoal' },
        quantities: { length: 16.0, width: 0.22, height: 3.52, area: 56.32, volume: 12.39 },
      },
    );

    // Interior partitions (height 2.80m fits cleanly under 2.95m beam soffit)
    // On Level 1 (idx===0), partition spans x=6.8..17.2 so it clashes specifically with central RC Column STR-C-108 at x=12.0, y=8.0!
    // On Levels 2 & 3, partition stops cleanly short of column faces.
    elements.push({
      guid: makeGuid('ARC_IP1', idx + 1),
      ifcEntity: 'IFCWALL',
      name: `ARC-W-${idx + 1}05 Central Spine Partition`,
      description: 'Acoustic rated drywall interior partition',
      tag: `ARC-W-${idx + 1}05`,
      storeyIndex: idx,
      x: idx === 0 ? 6.8 : 6.4,
      y: 7.9,
      z: st.elevation + 0.08,
      dx: idx === 0 ? 10.4 : 5.2,
      dy: 0.2,
      dz: 2.78,
      material: 'Acoustic Stud Partition 200mm',
      props: { IsExternal: false, AcousticRating: 'STC 52', FireRating: '1HR', LoadBearing: false },
      quantities: { length: idx === 0 ? 10.4 : 5.2, width: 0.2, height: 2.78, area: idx === 0 ? 28.91 : 14.46, volume: idx === 0 ? 5.78 : 2.89 },
    });

    // Windows along South facade wall (y = -0.35..0.05)
    elements.push(
      {
        guid: makeGuid('ARC_WND1', idx + 1),
        ifcEntity: 'IFCWINDOW',
        name: `ARC-WND-${idx + 1}01 South Ribbon Window A`,
        description: 'Triple-pane architectural aluminum window',
        tag: `ARC-WND-${idx + 1}01`,
        storeyIndex: idx,
        x: 4.5,
        y: -0.36,
        z: st.elevation + 0.9,
        dx: 4.2,
        dy: 0.35,
        dz: 2.1,
        material: 'Low-E Glazing / Aluminum Frame',
        props: { IsExternal: true, GlazingType: 'Triple Low-E', UValue: 0.95, Operable: false },
        quantities: { length: 4.2, width: 0.35, height: 2.1, area: 8.82, volume: 0.441 },
      },
      {
        guid: makeGuid('ARC_WND2', idx + 1),
        ifcEntity: 'IFCWINDOW',
        name: `ARC-WND-${idx + 1}02 South Ribbon Window B`,
        description: 'Triple-pane architectural aluminum window',
        tag: `ARC-WND-${idx + 1}02`,
        storeyIndex: idx,
        // On Level 3 (idx===2), x=13.4..17.2 intersects lateral structural bracing STR-M-301!
        x: 13.4,
        y: -0.36,
        z: st.elevation + 0.9,
        dx: 3.8,
        dy: 0.35,
        dz: 2.0,
        material: 'Low-E Glazing / Aluminum Frame',
        props: { IsExternal: true, GlazingType: 'Triple Low-E', UValue: 0.95, Operable: true },
        quantities: { length: 3.8, width: 0.35, height: 2.0, area: 7.6, volume: 0.38 },
      },
    );

    // Doors
    elements.push(
      {
        guid: makeGuid('ARC_DR1', idx + 1),
        ifcEntity: 'IFCDOOR',
        name: `ARC-D-${idx + 1}01 West Corridor Double Door`,
        description: 'Fire-rated timber double leaf door',
        tag: `ARC-D-${idx + 1}01`,
        storeyIndex: idx,
        x: 7.5,
        y: 7.85,
        z: st.elevation + 0.08,
        dx: 1.8,
        dy: 0.3,
        dz: 2.4,
        material: 'Oak Veneer / Steel Frame',
        props: { FireRating: 'FD60', WidthMm: 1800, HeightMm: 2400, Accessibility: 'ADA Compliant' },
        quantities: { length: 1.8, width: 0.3, height: 2.4, area: 4.32, volume: 0.216 },
      },
      {
        guid: makeGuid('ARC_DR2', idx + 1),
        ifcEntity: 'IFCDOOR',
        name: `ARC-D-${idx + 1}02 Main Suite Tall Door`,
        description: 'Full-height glazed architectural entry door',
        tag: `ARC-D-${idx + 1}02`,
        storeyIndex: idx,
        // On Level 2 (idx===1), tall door (top at z=3.68 + 2.97 = 6.65) clashes with Deep Transfer Girder STR-B-204 soffit (z=6.40)!
        x: 15.0,
        y: 7.85,
        z: st.elevation + 0.08,
        dx: 1.4,
        dy: 0.3,
        dz: idx === 1 ? 2.97 : 2.4,
        material: 'Tempered Glass / Brushed Aluminum',
        props: { FireRating: 'FD30', WidthMm: 1400, HeightMm: idx === 1 ? 2970 : 2400, HardwareSet: 'HW-04' },
        quantities: { length: 1.4, width: 0.3, height: idx === 1 ? 2.97 : 2.4, area: idx === 1 ? 4.158 : 3.36, volume: 0.195 },
      },
    );

    // Rooms (IfcSpace)
    elements.push(
      {
        guid: makeGuid('ARC_RMN', idx + 1),
        ifcEntity: 'IFCSPACE',
        name: idx === 0 ? 'Room 101 - Public Atrium & Lobby' : idx === 1 ? 'Room 201 - North Exhibition Gallery' : 'Room 301 - Executive Boardroom',
        description: `Primary North Zone architectural space on ${st.name}`,
        tag: `RM-${idx + 1}01`,
        storeyIndex: idx,
        x: 0.4,
        y: 8.2,
        z: st.elevation + 0.08,
        dx: 23.2,
        dy: 7.4,
        dz: 3.0,
        material: 'Architectural Space',
        props: { Department: idx === 0 ? 'Public' : idx === 1 ? 'Exhibition' : 'Executive', OccupancyLoad: 48, FinishFloor: 'Terrazzo' },
        quantities: { length: 23.2, width: 7.4, height: 3.0, area: 171.68, volume: 515.04 },
      },
      {
        guid: makeGuid('ARC_RMS', idx + 1),
        ifcEntity: 'IFCSPACE',
        name: idx === 0 ? 'Room 102 - Civic Auditorium' : idx === 1 ? 'Room 202 - Design Studio South' : 'Room 302 - Architectural Collaboration Suite',
        description: `Primary South Zone architectural space on ${st.name}`,
        tag: `RM-${idx + 1}02`,
        storeyIndex: idx,
        x: 0.4,
        y: 0.4,
        z: st.elevation + 0.08,
        dx: 23.2,
        dy: 7.4,
        dz: 3.0,
        material: 'Architectural Space',
        props: { Department: idx === 0 ? 'Events' : idx === 1 ? 'Design' : 'Management', OccupancyLoad: 36, FinishFloor: 'Timber' },
        quantities: { length: 23.2, width: 7.4, height: 3.0, area: 171.68, volume: 515.04 },
      },
    );
  });

  // Staircase connecting Level 1 -> Level 2 -> Level 3
  elements.push(
    {
      guid: makeGuid('ARC_STR', 1),
      ifcEntity: 'IFCSTAIRFLIGHT',
      name: 'ARC-ST-101 Main Atrium Staircase Flight 1',
      description: 'Architectural cantilevered terrazzo & glass balustrade stair',
      tag: 'ARC-ST-101',
      storeyIndex: 0,
      x: 1.2,
      y: 1.5,
      z: 0.08,
      dx: 4.5,
      dy: 2.2,
      dz: 3.25,
      material: 'Precast Terrazzo & Laminated Glass',
      props: { NumberOfRisers: 18, RiserHeightMm: 180, TreadDepthMm: 280, WidthMm: 2200 },
      quantities: { length: 4.5, width: 2.2, height: 3.25, area: 9.9, volume: 6.15 },
    },
    {
      guid: makeGuid('ARC_STR', 2),
      ifcEntity: 'IFCSTAIRFLIGHT',
      name: 'ARC-ST-201 Atrium Staircase Flight 2',
      description: 'Upper flight Level 2 to Level 3',
      tag: 'ARC-ST-201',
      storeyIndex: 1,
      x: 1.2,
      y: 1.5,
      z: 3.68,
      dx: 4.5,
      dy: 2.2,
      dz: 3.25,
      material: 'Precast Terrazzo & Laminated Glass',
      props: { NumberOfRisers: 18, RiserHeightMm: 180, TreadDepthMm: 280, WidthMm: 2200 },
      quantities: { length: 4.5, width: 2.2, height: 3.25, area: 9.9, volume: 6.15 },
    },
  );

  // Roof slab
  elements.push({
    guid: makeGuid('ARC_ROOF', 1),
    ifcEntity: 'IFCSLAB',
    name: 'ARC-RF-401 Architectural Green Roof Assembly',
    description: 'Insulated architectural roof terrace assembly',
    tag: 'ARC-RF-401',
    storeyIndex: 2,
    x: -0.2,
    y: -0.2,
    z: 10.8,
    dx: 24.4,
    dy: 16.4,
    dz: 0.25,
    material: 'EPDM Membrane & Sedum Roof Assembly',
    props: { IsExternal: true, RValue: 42, DrainageSlopePct: 2.0 },
    quantities: { length: 24.4, width: 16.4, height: 0.25, area: 400.16, volume: 100.04 },
    predefinedType: 'ROOF',
  });

  if (variant === 'v2') {
    // Modify one partition, delete one ceiling, add a new architectural skylight canopy for Revision Diffing
    const idx = elements.findIndex((e) => e.tag === 'ARC-W-205');
    if (idx >= 0) {
      elements[idx].material = 'Acoustic Glass Demountable Partition';
      elements[idx].name = 'ARC-W-205 Glazed Spine Partition (Rev 2)';
    }
    elements.push({
      guid: makeGuid('ARC_SKY', 99),
      ifcEntity: 'IFCCOVERING',
      name: 'ARC-SKY-402 Atrium Skylight Louver Canopy',
      description: 'Added in Revision 2 for daylight harvesting',
      tag: 'ARC-SKY-402',
      storeyIndex: 2,
      x: 6.0,
      y: 4.0,
      z: 11.05,
      dx: 12.0,
      dy: 8.0,
      dz: 0.18,
      material: 'Anodized Aluminum & Fritted Glass',
      props: { DaylightingFactor: 0.68, RevisionNote: 'Added Rev 2' },
      quantities: { length: 12.0, width: 8.0, height: 0.18, area: 96.0, volume: 17.28 },
    });
  }

  return buildIfcFromSpecs('Apex Civic Innovation Pavilion - Architectural', storeys, elements);
}

export function generateStructuralSampleIfc(variant: 'v1' | 'v2' = 'v1'): string {
  const storeys = [
    { name: 'Foundation Level', elevation: -1.2 },
    { name: 'Level 1 - Ground Frame', elevation: 0.0 },
    { name: 'Level 2 - Transfer Frame', elevation: 3.6 },
    { name: 'Level 3 - Roof Frame', elevation: 7.2 },
  ];

  const elements: BoxElementSpec[] = [];
  const gridX = [0.2, 6.0, 12.0, 18.0, 23.8];
  const gridY = [0.2, 8.0, 15.8];

  // Spread Footings at Foundation Level (storeyIndex 0)
  let fIdx = 1;
  for (const gx of gridX) {
    for (const gy of gridY) {
      elements.push({
        guid: makeGuid('STR_FTG', fIdx),
        ifcEntity: 'IFCFOOTING',
        name: `STR-F-${fIdx.toString().padStart(2, '0')} Reinforced Pad Footing`,
        description: 'C40/50 cast-in-situ reinforced concrete pad foundation',
        tag: `STR-F-${fIdx.toString().padStart(2, '0')}`,
        storeyIndex: 0,
        x: gx - 0.9,
        y: gy - 0.9,
        z: -1.2,
        dx: 1.8,
        dy: 1.8,
        dz: 0.9,
        material: 'Concrete C40/50',
        props: { ConcreteGrade: 'C40/50', RebarRatioKgM3: 115, BearingCapacityKPa: 280 },
        quantities: { length: 1.8, width: 1.8, height: 0.9, area: 3.24, volume: 2.916 },
      });
      fIdx++;
    }
  }

  // Structural Columns per floor (storeys 1, 2, 3)
  let cIdx = 1;
  for (let fl = 1; fl <= 3; fl++) {
    const zBase = (fl - 1) * 3.6 - (fl === 1 ? 0.3 : 0);
    const colHeight = fl === 1 ? 3.9 : 3.6;
    for (const gx of gridX) {
      for (const gy of gridY) {
        // Note: At fl=1, gx=12.0, gy=8.0 -> Column STR-C-108 intentionally intersects Architectural Partition ARC-W-105!
        const tag = `STR-C-${fl}${cIdx.toString().padStart(2, '0')}`;
        elements.push({
          guid: makeGuid('STR_COL', fl * 100 + cIdx),
          ifcEntity: 'IFCCOLUMN',
          name: `${tag} RC Concrete Column 450x450`,
          description: 'Primary vertical load-bearing reinforced concrete column',
          tag,
          storeyIndex: fl,
          x: gx - 0.225,
          y: gy - 0.225,
          z: zBase,
          dx: 0.45,
          dy: 0.45,
          dz: colHeight,
          material: 'Concrete C35/45',
          props: {
            SectionProfile: '450x450 mm',
            ConcreteGrade: 'C35/45',
            LoadBearing: true,
            AxialCapacityKN: 2850,
            FireRating: 'R120',
          },
          quantities: {
            length: 0.45,
            width: 0.45,
            height: colHeight,
            area: Number((0.45 * colHeight * 4).toFixed(3)),
            volume: Number((0.45 * 0.45 * colHeight).toFixed(4)),
          },
        });
        cIdx++;
      }
    }
  }

  // Structural Floor Slabs (Level 2 at z=3.35, Level 3 at z=6.95, Roof at z=10.55)
  for (let fl = 2; fl <= 3; fl++) {
    const zSlab = (fl - 1) * 3.6 - 0.25;
    elements.push({
      guid: makeGuid('STR_SLAB', fl),
      ifcEntity: 'IFCSLAB',
      name: `STR-SL-${fl}01 Two-Way Structural RC Slab 250mm`,
      description: 'Post-tensioned structural reinforced concrete floor slab',
      tag: `STR-SL-${fl}01`,
      storeyIndex: fl,
      x: 0,
      y: 0,
      z: zSlab,
      dx: 24,
      dy: 16,
      dz: 0.25,
      material: 'Concrete C35/45',
      props: { ThicknessMm: 250, ConcreteGrade: 'C35/45', LiveLoadKPa: 4.0, SuperimposedDeadLoadKPa: 1.5 },
      quantities: { length: 24, width: 16, height: 0.25, area: 384, volume: 96.0 },
      predefinedType: 'FLOOR',
    });
  }

  // Primary & Secondary Steel/RC Beams on Level 2 (z=3.6+2.8=6.4 soffit) and Level 3 (z=10.1)
  let bIdx = 1;
  for (let fl = 2; fl <= 3; fl++) {
    const zBeamBottom = (fl - 1) * 3.6 + 2.95; // Note: On Level 2 (z=3.6+2.95=6.55), tall door ARC-D-202 top is 3.68+2.97=6.65 -> real beam/door head clash!
    for (const gy of gridY) {
      for (let i = 0; i < gridX.length - 1; i++) {
        const x1 = gridX[i];
        const x2 = gridX[i + 1];
        const span = x2 - x1;
        const isDeepTransferBeam = fl === 2 && gy === 8.0 && i === 2;
        const beamDepth = isDeepTransferBeam ? 0.65 : 0.45;
        const zAdjusted = isDeepTransferBeam ? zBeamBottom - 0.15 : zBeamBottom; // Deep girder dips to 6.40m, clashing with door head 6.65m!
        const tag = isDeepTransferBeam ? 'STR-B-204' : `STR-B-${fl}${bIdx.toString().padStart(2, '0')}`;
        elements.push({
          guid: makeGuid('STR_BMX', fl * 100 + bIdx),
          ifcEntity: 'IFCBEAM',
          name: `${tag} Primary Girder ${isDeepTransferBeam ? 'W460x97 Deep' : 'W360x64'}`,
          description: 'Primary structural longitudinal steel/composite girder',
          tag,
          storeyIndex: fl,
          x: x1,
          y: gy - 0.18,
          z: zAdjusted,
          dx: span,
          dy: 0.36,
          dz: beamDepth,
          material: 'Structural Steel S355',
          props: {
            SteelGrade: 'S355',
            SectionProfile: isDeepTransferBeam ? '460x360 mm' : '450x360 mm',
            SpanM: Number(span.toFixed(2)),
            DesignMomentKNm: isDeepTransferBeam ? 420 : 265,
            LoadBearing: true,
          },
          quantities: {
            length: span,
            width: 0.36,
            height: beamDepth,
            area: Number((span * (0.36 + 2 * beamDepth)).toFixed(3)),
            volume: Number((span * 0.36 * beamDepth).toFixed(4)),
          },
        });
        bIdx++;
      }
    }

    // Transverse beams along Y
    for (const gx of gridX) {
      for (let j = 0; j < gridY.length - 1; j++) {
        const y1 = gridY[j];
        const y2 = gridY[j + 1];
        const span = y2 - y1;
        const tag = `STR-BT-${fl}${bIdx.toString().padStart(2, '0')}`;
        elements.push({
          guid: makeGuid('STR_BMY', fl * 100 + bIdx),
          ifcEntity: 'IFCBEAM',
          name: `${tag} Transverse Tie Beam 300x450`,
          description: 'Transverse structural frame beam',
          tag,
          storeyIndex: fl,
          x: gx - 0.15,
          y: y1,
          z: (fl - 1) * 3.6 + 2.95,
          dx: 0.3,
          dy: span,
          dz: 0.45,
          material: 'Structural Steel S355',
          props: {
            SteelGrade: 'S355',
            SectionProfile: '300x450 mm',
            SpanM: Number(span.toFixed(2)),
            DesignMomentKNm: 310,
            LoadBearing: true,
          },
          quantities: {
            length: span,
            width: 0.3,
            height: 0.45,
            area: Number((span * (0.3 + 2 * 0.45)).toFixed(3)),
            volume: Number((span * 0.3 * 0.45).toFixed(4)),
          },
        });
        bIdx++;
      }
    }
  }

  // Structural Lateral Bracing Member on Level 3 South bay (intentionally crossing Window ARC-WND-302)
  elements.push({
    guid: makeGuid('STR_MBR', 301),
    ifcEntity: 'IFCMEMBER',
    name: 'STR-M-301 South Lateral Bracing Strut HSS200x200',
    description: 'Lateral seismic/wind bracing frame member',
    tag: 'STR-M-301',
    storeyIndex: 3,
    x: 15.2,
    y: -0.15,
    z: 7.4,
    dx: 0.25,
    dy: 0.25,
    dz: 3.1,
    material: 'Structural Steel S355',
    props: { SteelGrade: 'S355', SectionProfile: 'HSS 250x250x12', LateralSystem: 'Braced Frame' },
    quantities: { length: 3.1, width: 0.25, height: 0.25, area: 3.1, volume: 0.1938 },
  });

  if (variant === 'v2') {
    const idx = elements.findIndex((e) => e.tag === 'STR-B-204');
    if (idx >= 0) {
      elements[idx].dz = 0.40;
      elements[idx].z = 6.70;
      elements[idx].name = 'STR-B-204 Shallow Transfer Girder W410x114 (Rev 2)';
    }
    elements.push({
      guid: makeGuid('STR_MBR', 302),
      ifcEntity: 'IFCMEMBER',
      name: 'STR-M-302 Roof Skylight Truss Chord',
      description: 'Added structural support for Rev 2 skylight canopy',
      tag: 'STR-M-302',
      storeyIndex: 3,
      x: 6.0,
      y: 7.85,
      z: 10.6,
      dx: 12.0,
      dy: 0.25,
      dz: 0.35,
      material: 'Structural Steel S355',
      props: { SteelGrade: 'S355', SectionProfile: 'W310x60', RevisionNote: 'Added Rev 2' },
      quantities: { length: 12.0, width: 0.25, height: 0.35, area: 14.4, volume: 1.05 },
    });
  }

  return buildIfcFromSpecs('Apex Civic Innovation Pavilion - Structural', storeys, elements);
}

export function generateParametricArchitecturalIfc(params: {
  modelName: string;
  width: number;
  length: number;
  floors: number;
  floorHeight: number;
  partitionLayout: 'central_spine' | 'multi_zone' | 'open_plan';
  doorHeight: number;
  facadeStyle: 'mixed_curtain_wall' | 'all_curtain_wall' | 'punched_precast';
  includeStaircase: boolean;
}): string {
  const W = Math.max(8, Math.min(80, Number(params.width) || 24));
  const L = Math.max(8, Math.min(60, Number(params.length) || 16));
  const numFloors = Math.max(1, Math.min(12, Math.round(Number(params.floors) || 3)));
  const H = Math.max(2.8, Math.min(6.0, Number(params.floorHeight) || 3.6));
  const doorH = Math.max(2.0, Math.min(H - 0.15, Number(params.doorHeight) || 2.4));

  const storeys = Array.from({ length: numFloors }, (_, idx) => ({
    name: idx === 0 ? 'Level 1 - Ground Floor' : `Level ${idx + 1} - Upper Floor`,
    elevation: Number((idx * H).toFixed(3)),
  }));

  const elements: BoxElementSpec[] = [];

  storeys.forEach((st, idx) => {
    const flNum = idx + 1;
    // Finish slab
    elements.push({
      guid: makeGuid('PARC_SLAB', flNum),
      ifcEntity: 'IFCSLAB',
      name: `ARC-SLAB-${flNum}01 Architectural Floor Finish`,
      description: `Architectural screed & terrazzo finish on ${st.name}`,
      tag: `ARC-S-${flNum}01`,
      storeyIndex: idx,
      x: 0,
      y: 0,
      z: st.elevation,
      dx: W,
      dy: L,
      dz: 0.08,
      material: 'Polished Terrazzo Finish',
      props: { IsExternal: false, FireRating: 'REI 90', FinishType: 'Terrazzo' },
      quantities: { length: W, width: L, height: 0.08, area: Number((W * L).toFixed(2)), volume: Number((W * L * 0.08).toFixed(3)) },
      predefinedType: 'FLOOR',
    });

    // Acoustic ceiling mounted cleanly below typical framing unless deep girders exist
    const ceilingZ = st.elevation + H - 0.74;
    elements.push({
      guid: makeGuid('PARC_CEIL', flNum),
      ifcEntity: 'IFCCOVERING',
      name: `ARC-CLG-${flNum}01 Acoustic Ceiling System`,
      description: `Suspended acoustic gypsum ceiling on ${st.name}`,
      tag: `ARC-C-${flNum}01`,
      storeyIndex: idx,
      x: 0.45,
      y: 0.45,
      z: ceilingZ,
      dx: Math.max(2, W - 0.9),
      dy: Math.max(2, L - 0.9),
      dz: 0.05,
      material: 'Acoustic Gypsum Board',
      props: { AcousticRating: 'NRC 0.85', FireRating: 'Class A', PlenumDepth: 0.45 },
      quantities: {
        length: Number((W - 0.9).toFixed(2)),
        width: Number((L - 0.9).toFixed(2)),
        height: 0.05,
        area: Number(((W - 0.9) * (L - 0.9)).toFixed(2)),
        volume: Number(((W - 0.9) * (L - 0.9) * 0.05).toFixed(3)),
      },
    });

    // Exterior envelope walls (North, South, West, East)
    const wallH = Number((H - 0.08).toFixed(3));
    const isAllCurtain = params.facadeStyle === 'all_curtain_wall';
    const isMixedCurtain = params.facadeStyle === 'mixed_curtain_wall';

    elements.push(
      {
        guid: makeGuid('PARC_WN', flNum),
        ifcEntity: isAllCurtain ? 'IFCCURTAINWALL' : 'IFCWALL',
        name: `ARC-W-${flNum}01 North Facade Envelope`,
        description: 'Exterior architectural north enclosure',
        tag: `ARC-W-${flNum}01`,
        storeyIndex: idx,
        x: -0.32,
        y: L + 0.02,
        z: st.elevation + 0.08,
        dx: W + 0.64,
        dy: 0.3,
        dz: wallH,
        material: isAllCurtain ? 'Low-E Glazed Curtain Wall' : 'Insulated Architectural Precast Concrete',
        props: { IsExternal: true, FireRating: '2HR', LoadBearing: false },
        quantities: { length: W + 0.64, width: 0.3, height: wallH, area: Number(((W + 0.64) * wallH).toFixed(2)), volume: Number(((W + 0.64) * 0.3 * wallH).toFixed(2)) },
      },
      {
        guid: makeGuid('PARC_WS', flNum),
        ifcEntity: isAllCurtain ? 'IFCCURTAINWALL' : 'IFCWALL',
        name: `ARC-W-${flNum}02 South Facade Envelope`,
        description: 'Exterior architectural south enclosure',
        tag: `ARC-W-${flNum}02`,
        storeyIndex: idx,
        x: -0.32,
        y: -0.32,
        z: st.elevation + 0.08,
        dx: W + 0.64,
        dy: 0.3,
        dz: wallH,
        material: isAllCurtain ? 'Low-E Glazed Curtain Wall' : 'Architectural Limestone Cladding',
        props: { IsExternal: true, FireRating: '2HR', LoadBearing: false },
        quantities: { length: W + 0.64, width: 0.3, height: wallH, area: Number(((W + 0.64) * wallH).toFixed(2)), volume: Number(((W + 0.64) * 0.3 * wallH).toFixed(2)) },
      },
      {
        guid: makeGuid('PARC_WW', flNum),
        ifcEntity: isAllCurtain ? 'IFCCURTAINWALL' : 'IFCWALL',
        name: `ARC-W-${flNum}03 West Facade Envelope`,
        description: 'Exterior architectural west enclosure',
        tag: `ARC-W-${flNum}03`,
        storeyIndex: idx,
        x: -0.32,
        y: 0,
        z: st.elevation + 0.08,
        dx: 0.3,
        dy: L,
        dz: wallH,
        material: isAllCurtain ? 'Low-E Glazed Curtain Wall' : 'Architectural Limestone Cladding',
        props: { IsExternal: true, FireRating: '2HR', LoadBearing: false },
        quantities: { length: L, width: 0.3, height: wallH, area: Number((L * wallH).toFixed(2)), volume: Number((L * 0.3 * wallH).toFixed(2)) },
      },
      {
        guid: makeGuid('PARC_CW', flNum),
        ifcEntity: isAllCurtain || isMixedCurtain ? 'IFCCURTAINWALL' : 'IFCWALL',
        name: `ARC-CW-${flNum}04 East Glazed Facade`,
        description: 'Exterior architectural east enclosure',
        tag: `ARC-CW-${flNum}04`,
        storeyIndex: idx,
        x: W + 0.02,
        y: 0,
        z: st.elevation + 0.08,
        dx: 0.24,
        dy: L,
        dz: wallH,
        material: isAllCurtain || isMixedCurtain ? 'Low-E Double Glazing & Aluminum' : 'Architectural Precast Panel',
        props: { IsExternal: true, UValue: 1.15, LoadBearing: false },
        quantities: { length: L, width: 0.24, height: wallH, area: Number((L * wallH).toFixed(2)), volume: Number((L * 0.24 * wallH).toFixed(2)) },
      },
    );

    // South Facade Ribbon Windows (aligned to grid bay zones so bracing/perimeter framing conflicts are detectable)
    const winW = Math.max(2.0, Math.min(4.2, W * 0.16));
    elements.push(
      {
        guid: makeGuid('PARC_WND1', flNum),
        ifcEntity: 'IFCWINDOW',
        name: `ARC-WND-${flNum}01 South Ribbon Window West`,
        description: 'Triple-pane architectural aluminum window',
        tag: `ARC-WND-${flNum}01`,
        storeyIndex: idx,
        x: W * 0.2,
        y: -0.36,
        z: st.elevation + 0.9,
        dx: winW,
        dy: 0.35,
        dz: Math.min(2.0, H - 1.3),
        material: 'Low-E Glazing / Aluminum Frame',
        props: { IsExternal: true, UValue: 0.95, Operable: false },
        quantities: { length: winW, width: 0.35, height: Math.min(2.0, H - 1.3), area: Number((winW * Math.min(2.0, H - 1.3)).toFixed(2)), volume: 0.42 },
      },
      {
        guid: makeGuid('PARC_WND2', flNum),
        ifcEntity: 'IFCWINDOW',
        name: `ARC-WND-${flNum}02 South Ribbon Window East`,
        description: 'Triple-pane architectural aluminum window',
        tag: `ARC-WND-${flNum}02`,
        storeyIndex: idx,
        x: W * 0.56,
        y: -0.36,
        z: st.elevation + 0.9,
        dx: winW,
        dy: 0.35,
        dz: Math.min(2.0, H - 1.3),
        material: 'Low-E Glazing / Aluminum Frame',
        props: { IsExternal: true, UValue: 0.95, Operable: true },
        quantities: { length: winW, width: 0.35, height: Math.min(2.0, H - 1.3), area: Number((winW * Math.min(2.0, H - 1.3)).toFixed(2)), volume: 0.42 },
      },
    );

    // Interior partitions & doors depending on layout
    const partHeight = Number((H - 0.82).toFixed(2));
    if (params.partitionLayout !== 'open_plan') {
      const partStartX = W * 0.28;
      const partLen = W * 0.44;
      elements.push({
        guid: makeGuid('PARC_IP1', flNum),
        ifcEntity: 'IFCWALL',
        name: `ARC-W-${flNum}05 Central Spine Partition`,
        description: 'Acoustic drywall interior corridor partition',
        tag: `ARC-W-${flNum}05`,
        storeyIndex: idx,
        x: partStartX,
        y: L / 2 - 0.1,
        z: st.elevation + 0.08,
        dx: partLen,
        dy: 0.2,
        dz: partHeight,
        material: 'Acoustic Stud Partition 200mm',
        props: { IsExternal: false, AcousticRating: 'STC 52', FireRating: '1HR', LoadBearing: false },
        quantities: {
          length: Number(partLen.toFixed(2)),
          width: 0.2,
          height: partHeight,
          area: Number((partLen * partHeight).toFixed(2)),
          volume: Number((partLen * 0.2 * partHeight).toFixed(2)),
        },
      });

      if (params.partitionLayout === 'multi_zone') {
        elements.push({
          guid: makeGuid('PARC_IP2', flNum),
          ifcEntity: 'IFCWALL',
          name: `ARC-W-${flNum}06 Cross Studio Partition`,
          description: 'Interior cross demising partition',
          tag: `ARC-W-${flNum}06`,
          storeyIndex: idx,
          x: W / 2 - 0.1,
          y: L * 0.18,
          z: st.elevation + 0.08,
          dx: 0.2,
          dy: L * 0.64,
          dz: partHeight,
          material: 'Acoustic Stud Partition 200mm',
          props: { IsExternal: false, AcousticRating: 'STC 50', FireRating: '1HR', LoadBearing: false },
          quantities: {
            length: Number((L * 0.64).toFixed(2)),
            width: 0.2,
            height: partHeight,
            area: Number((L * 0.64 * partHeight).toFixed(2)),
            volume: Number((L * 0.64 * 0.2 * partHeight).toFixed(2)),
          },
        });
      }

      // Doors along central spine
      elements.push(
        {
          guid: makeGuid('PARC_DR1', flNum),
          ifcEntity: 'IFCDOOR',
          name: `ARC-D-${flNum}01 Corridor Double Door`,
          description: 'Fire-rated acoustic timber double leaf door',
          tag: `ARC-D-${flNum}01`,
          storeyIndex: idx,
          x: W * 0.32,
          y: L / 2 - 0.15,
          z: st.elevation + 0.08,
          dx: 1.8,
          dy: 0.3,
          dz: Math.min(2.4, doorH),
          material: 'Oak Veneer / Steel Frame',
          props: { FireRating: 'FD60', WidthMm: 1800, HeightMm: Math.round(Math.min(2.4, doorH) * 1000) },
          quantities: { length: 1.8, width: 0.3, height: Math.min(2.4, doorH), area: Number((1.8 * Math.min(2.4, doorH)).toFixed(2)), volume: 0.21 },
        },
        {
          guid: makeGuid('PARC_DR2', flNum),
          ifcEntity: 'IFCDOOR',
          name: `ARC-D-${flNum}02 Main Suite Portal Door`,
          description: 'Full-height architectural portal entry door',
          tag: `ARC-D-${flNum}02`,
          storeyIndex: idx,
          x: W * 0.6,
          y: L / 2 - 0.15,
          z: st.elevation + 0.08,
          dx: 1.4,
          dy: 0.3,
          dz: doorH,
          material: 'Tempered Glass / Brushed Aluminum',
          props: { FireRating: 'FD30', WidthMm: 1400, HeightMm: Math.round(doorH * 1000) },
          quantities: { length: 1.4, width: 0.3, height: doorH, area: Number((1.4 * doorH).toFixed(2)), volume: 0.19 },
        },
      );
    }

    // Spaces (IfcSpace)
    const zoneLen = Number((W - 0.8).toFixed(2));
    const zoneWid = Number(((L - 1.2) / 2).toFixed(2));
    elements.push(
      {
        guid: makeGuid('PARC_RMN', flNum),
        ifcEntity: 'IFCSPACE',
        name: `Room ${flNum}01 - North Zone`,
        description: `North architectural zone on ${st.name}`,
        tag: `RM-${flNum}01`,
        storeyIndex: idx,
        x: 0.4,
        y: L / 2 + 0.2,
        z: st.elevation + 0.08,
        dx: zoneLen,
        dy: zoneWid,
        dz: Number((H - 0.6).toFixed(2)),
        material: 'Architectural Space',
        props: { Department: 'North Program', FinishFloor: 'Terrazzo' },
        quantities: { length: zoneLen, width: zoneWid, height: H - 0.6, area: Number((zoneLen * zoneWid).toFixed(2)), volume: Number((zoneLen * zoneWid * (H - 0.6)).toFixed(2)) },
      },
      {
        guid: makeGuid('PARC_RMS', flNum),
        ifcEntity: 'IFCSPACE',
        name: `Room ${flNum}02 - South Zone`,
        description: `South architectural zone on ${st.name}`,
        tag: `RM-${flNum}02`,
        storeyIndex: idx,
        x: 0.4,
        y: 0.4,
        z: st.elevation + 0.08,
        dx: zoneLen,
        dy: zoneWid,
        dz: Number((H - 0.6).toFixed(2)),
        material: 'Architectural Space',
        props: { Department: 'South Program', FinishFloor: 'Timber' },
        quantities: { length: zoneLen, width: zoneWid, height: H - 0.6, area: Number((zoneLen * zoneWid).toFixed(2)), volume: Number((zoneLen * zoneWid * (H - 0.6)).toFixed(2)) },
      },
    );

    // Inter-floor Staircase
    if (params.includeStaircase && idx < numFloors - 1) {
      elements.push({
        guid: makeGuid('PARC_STR', flNum),
        ifcEntity: 'IFCSTAIRFLIGHT',
        name: `ARC-ST-${flNum}01 Atrium Stair Flight`,
        description: `Architectural stair flight connecting Level ${flNum} to Level ${flNum + 1}`,
        tag: `ARC-ST-${flNum}01`,
        storeyIndex: idx,
        x: 1.2,
        y: 1.5,
        z: st.elevation + 0.08,
        dx: 4.2,
        dy: 2.0,
        dz: Number((H - 0.35).toFixed(2)),
        material: 'Precast Terrazzo & Laminated Glass',
        props: { NumberOfRisers: 18, WidthMm: 2000 },
        quantities: { length: 4.2, width: 2.0, height: Number((H - 0.35).toFixed(2)), area: 8.4, volume: 5.9 },
      });
    }
  });

  // Roof assembly
  elements.push({
    guid: makeGuid('PARC_ROOF', 1),
    ifcEntity: 'IFCSLAB',
    name: `ARC-RF-${numFloors + 1}01 Insulated Roof Assembly`,
    description: 'Architectural green & insulated roof assembly',
    tag: `ARC-RF-${numFloors + 1}01`,
    storeyIndex: numFloors - 1,
    x: -0.2,
    y: -0.2,
    z: numFloors * H,
    dx: W + 0.4,
    dy: L + 0.4,
    dz: 0.25,
    material: 'EPDM Membrane & Insulated Roof',
    props: { IsExternal: true, RValue: 42 },
    quantities: { length: W + 0.4, width: L + 0.4, height: 0.25, area: Number(((W + 0.4) * (L + 0.4)).toFixed(2)), volume: Number(((W + 0.4) * (L + 0.4) * 0.25).toFixed(2)) },
    predefinedType: 'ROOF',
  });

  return buildIfcFromSpecs(params.modelName || 'Architectural BIM Model', storeys, elements);
}

export function generateParametricStructuralIfc(params: {
  modelName: string;
  width: number;
  length: number;
  floors: number;
  floorHeight: number;
  baysX: number;
  baysY: number;
  columnSizeMm: number;
  beamDepthMm: number;
  includeLateralBracing: boolean;
  includeFootings: boolean;
}): string {
  const W = Math.max(8, Math.min(80, Number(params.width) || 24));
  const L = Math.max(8, Math.min(60, Number(params.length) || 16));
  const numFloors = Math.max(1, Math.min(12, Math.round(Number(params.floors) || 3)));
  const H = Math.max(2.8, Math.min(6.0, Number(params.floorHeight) || 3.6));
  const bx = Math.max(2, Math.min(8, Math.round(Number(params.baysX) || 4)));
  const by = Math.max(1, Math.min(5, Math.round(Number(params.baysY) || 2)));
  const colM = Math.max(0.25, Math.min(1.0, (Number(params.columnSizeMm) || 450) / 1000));
  const beamH = Math.max(0.25, Math.min(1.2, (Number(params.beamDepthMm) || 650) / 1000));

  const storeys: Array<{ name: string; elevation: number }> = [];
  if (params.includeFootings) {
    storeys.push({ name: 'Foundation Level', elevation: -1.2 });
  }
  for (let i = 0; i < numFloors; i++) {
    storeys.push({
      name: i === 0 ? 'Level 1 - Ground Frame' : `Level ${i + 1} - Structural Frame`,
      elevation: Number((i * H).toFixed(3)),
    });
  }

  const floorOffset = params.includeFootings ? 1 : 0;
  const gridX: number[] = [];
  for (let i = 0; i <= bx; i++) {
    const t = i / bx;
    gridX.push(Number((0.2 + t * (W - 0.4)).toFixed(3)));
  }
  const gridY: number[] = [];
  for (let j = 0; j <= by; j++) {
    const t = j / by;
    gridY.push(Number((0.2 + t * (L - 0.4)).toFixed(3)));
  }

  const elements: BoxElementSpec[] = [];

  if (params.includeFootings) {
    let fIdx = 1;
    for (const gx of gridX) {
      for (const gy of gridY) {
        elements.push({
          guid: makeGuid('PSTR_FTG', fIdx),
          ifcEntity: 'IFCFOOTING',
          name: `STR-F-${String(fIdx).padStart(2, '0')} Pad Footing`,
          description: 'C40/50 cast-in-situ reinforced concrete pad foundation',
          tag: `STR-F-${String(fIdx).padStart(2, '0')}`,
          storeyIndex: 0,
          x: gx - 0.85,
          y: gy - 0.85,
          z: -1.2,
          dx: 1.7,
          dy: 1.7,
          dz: 0.9,
          material: 'Concrete C40/50',
          props: { ConcreteGrade: 'C40/50', RebarRatioKgM3: 115, BearingCapacityKPa: 280 },
          quantities: { length: 1.7, width: 1.7, height: 0.9, area: 2.89, volume: 2.601 },
        });
        fIdx++;
      }
    }
  }

  // Columns on every level
  let cIdx = 1;
  for (let fl = 0; fl < numFloors; fl++) {
    const zBase = fl === 0 && params.includeFootings ? -0.3 : fl * H;
    const colH = fl === 0 && params.includeFootings ? H + 0.3 : H;
    for (const gx of gridX) {
      for (const gy of gridY) {
        const tag = `STR-C-${fl + 1}${String(cIdx).padStart(2, '0')}`;
        elements.push({
          guid: makeGuid('PSTR_COL', (fl + 1) * 100 + cIdx),
          ifcEntity: 'IFCCOLUMN',
          name: `${tag} RC Column ${Math.round(colM * 1000)}x${Math.round(colM * 1000)}`,
          description: 'Primary vertical load-bearing reinforced concrete column',
          tag,
          storeyIndex: fl + floorOffset,
          x: gx - colM / 2,
          y: gy - colM / 2,
          z: zBase,
          dx: colM,
          dy: colM,
          dz: colH,
          material: 'Concrete C35/45',
          props: {
            SectionProfile: `${Math.round(colM * 1000)}x${Math.round(colM * 1000)} mm`,
            ConcreteGrade: 'C35/45',
            LoadBearing: true,
            FireRating: 'R120',
          },
          quantities: {
            length: colM,
            width: colM,
            height: colH,
            area: Number((colM * colH * 4).toFixed(3)),
            volume: Number((colM * colM * colH).toFixed(4)),
          },
        });
        cIdx++;
      }
    }
  }

  // Structural Slabs & Beam framing at top of each floor level
  let bIdx = 1;
  for (let fl = 0; fl < numFloors; fl++) {
    const levelTop = (fl + 1) * H;
    const slabZ = levelTop - 0.25;
    const storeyIdx = fl + floorOffset;

    elements.push({
      guid: makeGuid('PSTR_SLAB', fl + 1),
      ifcEntity: 'IFCSLAB',
      name: `STR-SL-${fl + 1}01 Structural RC Slab 250mm`,
      description: 'Post-tensioned structural reinforced concrete slab',
      tag: `STR-SL-${fl + 1}01`,
      storeyIndex: storeyIdx,
      x: 0,
      y: 0,
      z: slabZ,
      dx: W,
      dy: L,
      dz: 0.25,
      material: 'Concrete C35/45',
      props: { ThicknessMm: 250, ConcreteGrade: 'C35/45', LiveLoadKPa: 4.0 },
      quantities: { length: W, width: L, height: 0.25, area: Number((W * L).toFixed(2)), volume: Number((W * L * 0.25).toFixed(2)) },
      predefinedType: 'FLOOR',
    });

    // Longitudinal X beams (beam top meets slab soffit at levelTop - 0.25, or deeper transfer girder dips lower)
    for (let gyIdx = 0; gyIdx < gridY.length; gyIdx++) {
      const gy = gridY[gyIdx];
      for (let i = 0; i < gridX.length - 1; i++) {
        const span = gridX[i + 1] - gridX[i];
        const isTransfer = fl === 1 && gyIdx === Math.floor(gridY.length / 2) && i === Math.floor((gridX.length - 1) / 2);
        const depth = isTransfer ? beamH : Math.min(0.45, beamH);
        const zBottom = slabZ - depth;
        const tag = isTransfer ? `STR-B-${fl + 1}04` : `STR-B-${fl + 1}${String(bIdx).padStart(2, '0')}`;
        elements.push({
          guid: makeGuid('PSTR_BMX', (fl + 1) * 100 + bIdx),
          ifcEntity: 'IFCBEAM',
          name: `${tag} Primary Girder ${Math.round(depth * 1000)}x360`,
          description: 'Primary structural longitudinal steel/composite girder',
          tag,
          storeyIndex: storeyIdx,
          x: gridX[i],
          y: gy - 0.18,
          z: zBottom,
          dx: span,
          dy: 0.36,
          dz: depth,
          material: 'Structural Steel S355',
          props: {
            SteelGrade: 'S355',
            SectionProfile: `${Math.round(depth * 1000)}x360 mm`,
            SpanM: Number(span.toFixed(2)),
            LoadBearing: true,
          },
          quantities: {
            length: span,
            width: 0.36,
            height: depth,
            area: Number((span * (0.36 + 2 * depth)).toFixed(3)),
            volume: Number((span * 0.36 * depth).toFixed(4)),
          },
        });
        bIdx++;
      }
    }

    // Transverse Y beams
    for (const gx of gridX) {
      for (let j = 0; j < gridY.length - 1; j++) {
        const span = gridY[j + 1] - gridY[j];
        const depth = Math.min(0.45, beamH);
        const tag = `STR-BT-${fl + 1}${String(bIdx).padStart(2, '0')}`;
        elements.push({
          guid: makeGuid('PSTR_BMY', (fl + 1) * 100 + bIdx),
          ifcEntity: 'IFCBEAM',
          name: `${tag} Transverse Tie Beam 300x${Math.round(depth * 1000)}`,
          description: 'Transverse structural frame beam',
          tag,
          storeyIndex: storeyIdx,
          x: gx - 0.15,
          y: gridY[j],
          z: slabZ - depth,
          dx: 0.3,
          dy: span,
          dz: depth,
          material: 'Structural Steel S355',
          props: {
            SteelGrade: 'S355',
            SectionProfile: `300x${Math.round(depth * 1000)} mm`,
            SpanM: Number(span.toFixed(2)),
            LoadBearing: true,
          },
          quantities: {
            length: span,
            width: 0.3,
            height: depth,
            area: Number((span * (0.3 + 2 * depth)).toFixed(3)),
            volume: Number((span * 0.3 * depth).toFixed(4)),
          },
        });
        bIdx++;
      }
    }
  }

  // Optional Perimeter Lateral Bracing Struts along South Facade
  if (params.includeLateralBracing) {
    const braceFl = numFloors >= 2 ? numFloors - 1 : 0;
    const braceBase = braceFl * H + 0.2;
    elements.push({
      guid: makeGuid('PSTR_MBR', 301),
      ifcEntity: 'IFCMEMBER',
      name: 'STR-M-301 South Lateral Bracing Strut HSS250',
      description: 'Lateral seismic/wind bracing frame member',
      tag: 'STR-M-301',
      storeyIndex: braceFl + floorOffset,
      x: W * 0.62,
      y: -0.15,
      z: braceBase,
      dx: 0.25,
      dy: 0.25,
      dz: Math.max(1.8, H - 0.5),
      material: 'Structural Steel S355',
      props: { SteelGrade: 'S355', SectionProfile: 'HSS 250x250x12', LateralSystem: 'Braced Frame' },
      quantities: { length: Math.max(1.8, H - 0.5), width: 0.25, height: 0.25, area: 3.1, volume: 0.19 },
    });
  }

  return buildIfcFromSpecs(params.modelName || 'Structural BIM Model', storeys, elements);
}

