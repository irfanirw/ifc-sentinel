// Hardcoded Singapore check set (spec D2 — no config layer, no ruleset files).
// Design Gateway = rules flagged D (75). Construction Gateway = all rules (158).
//
// Each entry is a *static* manifest row; the implementation lives in
// js/checks/<module>/index.js and is lazy-loaded by the registry (REQ-16).
//
// Thresholds come from the shared value presets (data/value-presets.json) where a
// rule declares `inputs`. They are indicative screening values for pre-submission
// coordination — the QP remains responsible for the statutory interpretation.

const BASIS = {
  BCA: 'Building Control Regulations · Approved Document',
  BCA_ACC: 'Code on Accessibility in the Built Environment',
  URA: 'URA Development Control guidelines',
  SCDF: 'SCDF Fire Code',
  LTA: 'LTA Code of Practice — Vehicle Parking Provision',
  NEA: 'NEA Code of Practice on Environmental Health',
  NPARKS: 'NParks Landscape Replacement Areas guidelines',
  PUB: 'PUB Code of Practice on Surface Water Drainage',
  'IFC-SG': 'CORENET X · IFC-SG Industry Mapping',
};

const PRESET_INPUT = { id: 'presets', kind: 'custom', label: 'Value presets', file: 'data/value-presets.json' };

// property-set candidates (IFC-SG first, then the buildingSMART standard pset)
const PS = {
  door: ['SGPset_Door', 'Pset_DoorCommon'],
  wall: ['SGPset_Wall', 'Pset_WallCommon'],
  slab: ['SGPset_Slab', 'Pset_SlabCommon'],
  column: ['SGPset_Column', 'Pset_ColumnCommon'],
  beam: ['SGPset_Beam', 'Pset_BeamCommon'],
  window: ['SGPset_Window', 'Pset_WindowCommon'],
  roof: ['SGPset_Roof', 'Pset_RoofCommon'],
  stair: ['SGPset_Stair', 'Pset_StairCommon'],
  railing: ['SGPset_Railing', 'Pset_RailingCommon'],
  ramp: ['SGPset_Ramp', 'Pset_RampCommon'],
  covering: ['SGPset_Covering', 'Pset_CoveringCommon'],
  curtain: ['SGPset_CurtainWall', 'Pset_CurtainWallCommon'],
  space: ['SGPset_Space', 'Pset_SpaceCommon', 'Pset_SpaceOccupancyRequirements', 'Pset_SpaceFireSafetyRequirements'],
  gfa: ['SGPset_SpaceArea_GFA'],
  gfaVerify: ['SGPset_SpaceArea_Verification'],
  site: ['SGPset_Site', 'Pset_SiteCommon'],
  building: ['SGPset_Building', 'Pset_BuildingCommon'],
  storey: ['SGPset_BuildingStorey', 'Pset_BuildingStoreyCommon'],
  geo: ['SGPset_GeographicElement', 'Pset_GeographicElementCommon'],
  pile: ['SGPset_Pile', 'Pset_PileCommon'],
  footing: ['SGPset_Footing', 'Pset_FootingCommon'],
  transport: ['SGPset_TransportElement', 'Pset_TransportElementCommon'],
  light: ['SGPset_LightFixture', 'Pset_LightFixtureTypeCommon'],
  damper: ['SGPset_Damper', 'Pset_DamperTypeCommon'],
  drain: ['SGPset_DrainageSystem', 'SGPset_FlowTerminal', 'SGPset_PipeSegment'],
};

// ----- implementation shorthands -----
const value = (entity, psets, prop, test = 'present', where) => ({ module: 'ifc-values', fn: 'value', params: { entity, psets, prop, test, where } });
const presence = (entity, where, params = {}) => ({ module: 'ifc-values', fn: 'presence', params: { entity, where, ...params } });
const material = (entity) => ({ module: 'ifc-values', fn: 'material', params: { entity } });
const attr = (entity, attribute, where) => ({ module: 'ifc-values', fn: 'attribute', params: { entity, attribute, where } });
const fn = (module, name, params = {}) => ({ module, fn: name, params });

const ROWS = [];
// row(id, authority, priority, gw, component, title, summary, impl, opts)
function row(id, authority, priority, gw, component, title, summary, impl, opts = {}) {
  ROWS.push({
    id, authority, priority, gateways: gw === 'D' ? ['design', 'construction'] : ['construction'],
    component, title, summary, basis: opts.basis || BASIS[authority],
    requires: { entities: [].concat(opts.requires || component) },
    inputs: opts.inputs ? [PRESET_INPUT] : [],
    ...impl,
  });
}

// ============================ BCA (42 · 18 design) ============================
row('bca-setback', 'BCA', 'high', 'D', 'IfcSite', 'Boundary setback check', 'Front, rear and side distances from the building to the plot boundary meet the minimum for the plot.', fn('bca', 'setback'), { inputs: true, requires: ['IfcSite', 'IfcBuilding'] });
row('bca-ceiling-height', 'BCA', 'high', 'D', 'IfcSpace', 'Minimum ceiling height', 'Habitable and commercial spaces meet the minimum floor-to-ceiling height.', fn('bca', 'ceilingHeight'), { inputs: true });
row('bca-door-clear-width', 'BCA', 'high', 'D', 'IfcDoor', 'Accessible door clear width', 'Doors on the accessible route provide the minimum clear opening width.', fn('bca', 'doorWidth'), { inputs: true, basis: BASIS.BCA_ACC });
row('bca-corridor-width', 'BCA', 'medium', 'D', 'IfcSpace', 'Corridor clear width', 'Corridor and passage spaces provide the minimum clear width.', fn('bca', 'corridorWidth'), { inputs: true });
row('bca-stair-riser', 'BCA', 'medium', 'D', 'IfcStair', 'Stair riser height', 'Stair riser height does not exceed 175 mm.', value('IfcStair', PS.stair, 'RiserHeight', { max: 0.175, unit: 'm' }));
row('bca-stair-tread', 'BCA', 'medium', 'D', 'IfcStair', 'Stair tread depth', 'Stair tread (going) is at least 250 mm.', value('IfcStair', PS.stair, 'TreadLength', { min: 0.25, unit: 'm' }));
row('bca-railing-height', 'BCA', 'high', 'D', 'IfcRailing', 'Barrier / railing height', 'Protective barriers are at least 1.0 m high.', value('IfcRailing', PS.railing, 'Height', { min: 1.0, unit: 'm' }));
row('bca-wall-loadbearing', 'BCA', 'medium', 'D', 'IfcWall', 'Wall load-bearing flag', 'Every wall declares LoadBearing.', value('IfcWall', PS.wall, 'LoadBearing'));
row('bca-wall-isexternal', 'BCA', 'medium', 'D', 'IfcWall', 'Wall IsExternal flag', 'Every wall declares IsExternal (envelope classification).', value('IfcWall', PS.wall, 'IsExternal'));
row('bca-slab-loadbearing', 'BCA', 'low', 'D', 'IfcSlab', 'Slab load-bearing flag', 'Every slab declares LoadBearing.', value('IfcSlab', PS.slab, 'LoadBearing'));
row('bca-column-loadbearing', 'BCA', 'low', 'D', 'IfcColumn', 'Column load-bearing flag', 'Every column declares LoadBearing.', value('IfcColumn', PS.column, 'LoadBearing'));
row('bca-beam-loadbearing', 'BCA', 'low', 'D', 'IfcBeam', 'Beam load-bearing flag', 'Every beam declares LoadBearing.', value('IfcBeam', PS.beam, 'LoadBearing'));
row('bca-window-isexternal', 'BCA', 'low', 'D', 'IfcWindow', 'Window IsExternal flag', 'Every window declares IsExternal.', value('IfcWindow', PS.window, 'IsExternal'));
row('bca-space-occupancy', 'BCA', 'high', 'D', 'IfcSpace', 'Space occupancy type', 'Every space declares its OccupancyType code.', value('IfcSpace', PS.space, 'OccupancyType', 'present', { not: 'gfa' }));
row('bca-door-barrier-free', 'BCA', 'medium', 'D', 'IfcDoor', 'Barrier-free door flag', 'Doors declare BarrierFreeAccessibility.', value('IfcDoor', PS.door, 'BarrierFreeAccessibility'), { basis: BASIS.BCA_ACC });
row('bca-roof-isexternal', 'BCA', 'low', 'D', 'IfcRoof', 'Roof IsExternal flag', 'Roofs declare IsExternal.', value('IfcRoof', PS.roof, 'IsExternal'));
row('bca-envelope-thermal', 'BCA', 'medium', 'D', 'IfcWall', 'Envelope thermal transmittance', 'External walls declare ThermalTransmittance (U-value) for ETTV.', value('IfcWall', PS.wall, 'ThermalTransmittance', 'present', { external: true }));
row('bca-accessible-toilet', 'BCA', 'medium', 'D', 'IfcSpace', 'Accessible toilet provision', 'At least one accessible toilet is provided in the development.', fn('bca', 'accessibleToilet'), { basis: BASIS.BCA_ACC });
row('bca-ramp-gradient', 'BCA', 'high', 'C', 'IfcRamp', 'Pedestrian ramp gradient', 'Pedestrian ramps are no steeper than 1:12.', fn('bca', 'rampGradient'), { basis: BASIS.BCA_ACC });
row('bca-window-ventilation', 'BCA', 'medium', 'C', 'IfcWindow', 'Natural ventilation openings', 'Window area on each storey is at least 5% of the floor area served.', fn('bca', 'ventilation'), { requires: ['IfcWindow', 'IfcSpace'] });
row('bca-stair-headroom', 'BCA', 'medium', 'C', 'IfcStair', 'Stair headroom', 'Stairs provide at least 2.0 m clear headroom.', value('IfcStair', PS.stair, 'Headroom', { min: 2.0, unit: 'm' }));
row('bca-stair-width', 'BCA', 'medium', 'C', 'IfcStair', 'Stair clear width', 'Stairs declare a clear width of at least 1.0 m.', value('IfcStair', PS.stair, 'ClearWidth', { min: 1.0, unit: 'm' }));
row('bca-wall-material', 'BCA', 'low', 'C', 'IfcWall', 'Wall material assigned', 'Walls carry a material assignment.', material('IfcWall'));
row('bca-slab-material', 'BCA', 'low', 'C', 'IfcSlab', 'Slab material assigned', 'Slabs carry a material assignment.', material('IfcSlab'));
row('bca-column-material', 'BCA', 'low', 'C', 'IfcColumn', 'Column material assigned', 'Columns carry a material assignment.', material('IfcColumn'));
row('bca-beam-material', 'BCA', 'low', 'C', 'IfcBeam', 'Beam material assigned', 'Beams carry a material assignment.', material('IfcBeam'));
row('bca-wall-acoustic', 'BCA', 'low', 'C', 'IfcWall', 'Wall acoustic rating', 'Walls declare AcousticRating.', value('IfcWall', PS.wall, 'AcousticRating'));
row('bca-slab-acoustic', 'BCA', 'low', 'C', 'IfcSlab', 'Slab acoustic rating', 'Slabs declare AcousticRating.', value('IfcSlab', PS.slab, 'AcousticRating'));
row('bca-wall-width', 'BCA', 'low', 'C', 'IfcWall', 'Wall thickness quantity', 'Walls carry a Width quantity.', value('IfcWall', ['Qto_WallBaseQuantities', 'BaseQuantities', ...PS.wall], 'Width'));
row('bca-slab-depth', 'BCA', 'low', 'C', 'IfcSlab', 'Slab depth quantity', 'Slabs carry a Depth quantity.', value('IfcSlab', ['Qto_SlabBaseQuantities', 'BaseQuantities', ...PS.slab], 'Depth'));
row('bca-column-grade', 'BCA', 'medium', 'C', 'IfcColumn', 'Column concrete grade', 'Structural columns declare ConcreteGrade.', value('IfcColumn', PS.column, 'ConcreteGrade'));
row('bca-beam-grade', 'BCA', 'medium', 'C', 'IfcBeam', 'Beam concrete grade', 'Structural beams declare ConcreteGrade.', value('IfcBeam', PS.beam, 'ConcreteGrade'));
row('bca-slab-grade', 'BCA', 'medium', 'C', 'IfcSlab', 'Slab concrete grade', 'Structural slabs declare ConcreteGrade.', value('IfcSlab', PS.slab, 'ConcreteGrade'));
row('bca-wall-grade', 'BCA', 'low', 'C', 'IfcWall', 'Structural wall grade', 'Load-bearing walls declare ConcreteGrade.', value('IfcWall', PS.wall, 'ConcreteGrade', 'present', { loadBearing: true }));
row('bca-pile-capacity', 'BCA', 'medium', 'C', 'IfcPile', 'Pile working load', 'Piles declare their working load capacity.', value('IfcPile', PS.pile, 'WorkingLoad'));
row('bca-footing-grade', 'BCA', 'medium', 'C', 'IfcFooting', 'Footing concrete grade', 'Footings declare ConcreteGrade.', value('IfcFooting', PS.footing, 'ConcreteGrade'));
row('bca-covering-finish', 'BCA', 'low', 'C', 'IfcCovering', 'Covering finish declared', 'Coverings declare a Finish / material.', value('IfcCovering', PS.covering, 'Finish'));
row('bca-curtainwall-thermal', 'BCA', 'medium', 'C', 'IfcCurtainWall', 'Curtain wall U-value', 'Curtain walls declare ThermalTransmittance.', value('IfcCurtainWall', PS.curtain, 'ThermalTransmittance'));
row('bca-window-thermal', 'BCA', 'medium', 'C', 'IfcWindow', 'Window U-value', 'External windows declare ThermalTransmittance.', value('IfcWindow', PS.window, 'ThermalTransmittance', 'present', { external: true }));
row('bca-door-operation', 'BCA', 'low', 'C', 'IfcDoor', 'Door operation type', 'Doors declare OperationType (swing / sliding …).', fn('ifc-values', 'doorOperation'));
row('bca-railing-nonclimbable', 'BCA', 'medium', 'C', 'IfcRailing', 'Non-climbable barrier', 'Barriers declare NonClimbable = TRUE.', value('IfcRailing', PS.railing, 'NonClimbable', { bool: true }));
row('bca-lift-capacity', 'BCA', 'medium', 'C', 'IfcTransportElement', 'Lift rated load', 'Lifts declare their rated load / capacity.', value('IfcTransportElement', PS.transport, 'CapacityByWeight'));

// ============================ URA (28 · 18 design) ============================
row('ura-georef-mapconversion', 'URA', 'high', 'D', 'IfcSite', 'Map conversion present', 'IfcMapConversion links the model to the SVY21 survey grid.', fn('georef', 'mapConversion'));
row('ura-georef-crs', 'URA', 'high', 'D', 'IfcSite', 'Projected CRS is SVY21', 'IfcProjectedCRS names SVY21 / EPSG:3414.', fn('georef', 'crs'), { inputs: true });
row('ura-georef-extent', 'URA', 'medium', 'D', 'IfcSite', 'Survey grid extent', 'Eastings / Northings fall inside the Singapore SVY21 grid.', fn('georef', 'extent'), { inputs: true });
row('ura-georef-latlon', 'URA', 'medium', 'D', 'IfcSite', 'Site latitude / longitude', 'IfcSite RefLatitude / RefLongitude locate the site in Singapore.', fn('georef', 'latlon'));
row('ura-gfa-quantum', 'URA', 'high', 'D', 'IfcSpace', 'GFA within plot ratio allowance', 'Total GFA does not exceed plot area × plot ratio.', fn('ura', 'gfaQuantum'), { inputs: true });
row('ura-gfa-development-use', 'URA', 'high', 'D', 'IfcSpace', 'GFA development use', 'Every GFA area space declares AGF_DevelopmentUse.', value('IfcSpace', PS.gfa, 'AGF_DevelopmentUse', 'present', { space: 'gfa' }));
row('ura-gfa-use-quantum', 'URA', 'high', 'D', 'IfcSpace', 'GFA use quantum', 'Every GFA area space declares AGF_UseQuantum.', value('IfcSpace', PS.gfa, 'AGF_UseQuantum', 'present', { space: 'gfa' }));
row('ura-gfa-verification', 'URA', 'medium', 'D', 'IfcSpace', 'GFA inclusion verified', 'Every GFA area space declares AVF_IncludeAsGFA.', value('IfcSpace', PS.gfaVerify, 'AVF_IncludeAsGFA', 'present', { space: 'gfa' }));
row('ura-building-height', 'URA', 'high', 'D', 'IfcBuilding', 'Building height control', 'Building height does not exceed the height control for the plot.', fn('ura', 'buildingHeight'), { inputs: true });
row('ura-site-coverage', 'URA', 'medium', 'D', 'IfcSite', 'Site coverage', 'Building footprint over plot area is within the allowable site coverage.', fn('ura', 'siteCoverage'), { inputs: true });
row('ura-storey-height', 'URA', 'medium', 'D', 'IfcBuildingStorey', 'Floor-to-floor height', 'Storey heights above 5 m are flagged — URA may count excess height as additional GFA.', fn('ura', 'storeyHeight'));
row('ura-space-name', 'URA', 'low', 'D', 'IfcSpace', 'Space name', 'Every space carries a Name.', attr('IfcSpace', 'name'));
row('ura-land-use', 'URA', 'medium', 'D', 'IfcSite', 'Land-use zoning', 'Site declares its Master Plan LandUseZoning.', value('IfcSite', PS.site, 'LandUseZoning'));
row('ura-gross-plot-ratio', 'URA', 'medium', 'D', 'IfcSite', 'Gross plot ratio declared', 'Site declares GrossPlotRatio.', value('IfcSite', PS.site, 'GrossPlotRatio'));
row('ura-lot-number', 'URA', 'medium', 'D', 'IfcSite', 'Land lot number', 'Site declares its land lot number (LandTitleNumber / LotNumber).', fn('ura', 'lotNumber'));
row('ura-gfa-name', 'URA', 'low', 'D', 'IfcSpace', 'GFA area name', 'Every GFA area space declares AGF_Name.', value('IfcSpace', PS.gfa, 'AGF_Name', 'present', { space: 'gfa' }));
row('ura-unit-number', 'URA', 'low', 'D', 'IfcSpace', 'Unit number', 'Strata / unit spaces declare UnitNumber.', value('IfcSpace', PS.space, 'UnitNumber', 'present', { not: 'gfa', text: 'unit|office|apartment|shop|retail' }));
row('ura-building-use', 'URA', 'medium', 'D', 'IfcBuilding', 'Building use', 'Building declares its predominant use.', value('IfcBuilding', PS.building, 'BuildingUse'));
row('ura-georef-truenorth', 'URA', 'low', 'C', 'IfcSite', 'True north', 'The model context defines TrueNorth.', fn('georef', 'trueNorth'));
row('ura-georef-height-datum', 'URA', 'low', 'C', 'IfcSite', 'Height datum (SHD)', 'Vertical datum is SHD and the site reference elevation is set.', fn('georef', 'heightDatum'), { inputs: true });
row('ura-balcony-ratio', 'URA', 'medium', 'C', 'IfcSpace', 'Balcony allowance', 'Balcony area stays within 10% of residential GFA.', fn('ura', 'balconyRatio'));
row('ura-bonus-gfa', 'URA', 'low', 'C', 'IfcSpace', 'Bonus GFA declared', 'Spaces claiming bonus GFA declare AGF_BonusGFAType.', fn('ura', 'bonusGfa'));
row('ura-storey-name', 'URA', 'low', 'C', 'IfcBuildingStorey', 'Storey name', 'Every storey carries a Name.', attr('IfcBuildingStorey', 'name'));
row('ura-storey-elevation', 'URA', 'low', 'C', 'IfcBuildingStorey', 'Storey elevation', 'Every storey carries an Elevation.', attr('IfcBuildingStorey', 'elevation'));
row('ura-building-name', 'URA', 'low', 'C', 'IfcBuilding', 'Building name', 'The building carries a Name.', attr('IfcBuilding', 'name'));
row('ura-postal-code', 'URA', 'low', 'C', 'IfcBuilding', 'Postal code', 'The building declares its PostalCode.', value('IfcBuilding', PS.building, 'PostalCode'));
row('ura-gfa-storey', 'URA', 'low', 'C', 'IfcSpace', 'GFA spaces contained by storeys', 'Every GFA area space is contained in a building storey.', fn('ura', 'gfaStorey'));
row('ura-gfa-area-declared', 'URA', 'medium', 'C', 'IfcSpace', 'GFA area quantity', 'Every GFA area space has a measurable area (quantity or geometry).', fn('ura', 'gfaAreaDeclared'));

// ============================ SCDF (35 · 14 design) ============================
row('scdf-door-fire-rating', 'SCDF', 'high', 'D', 'IfcDoor', 'Door fire rating', 'Every door declares FireRating.', value('IfcDoor', PS.door, 'FireRating'));
row('scdf-exit-door-width', 'SCDF', 'high', 'D', 'IfcDoor', 'Exit door clear width', 'Doors on escape routes provide the minimum clear width.', fn('scdf', 'exitDoorWidth'), { inputs: true });
row('scdf-dead-end', 'SCDF', 'high', 'D', 'IfcSpace', 'Dead-end corridor length', 'Dead-end corridors do not exceed the maximum length.', fn('scdf', 'deadEnd'), { inputs: true });
row('scdf-exit-stairs', 'SCDF', 'high', 'D', 'IfcStair', 'Two exit stairs per storey', 'Each upper storey is served by at least two exit staircases.', fn('scdf', 'exitStairs'), { requires: ['IfcStair', 'IfcBuildingStorey'] });
row('scdf-travel-distance', 'SCDF', 'high', 'D', 'IfcSpace', 'Travel distance to exit', 'Straight-line distance from any space to the nearest exit stair stays within the limit.', fn('scdf', 'travelDistance'), { requires: ['IfcSpace', 'IfcStair'] });
row('scdf-fire-compartment', 'SCDF', 'medium', 'D', 'IfcSpace', 'Fire compartment identifier', 'Every space declares its FireCompartment identifier.', fn('scdf', 'fireCompartment'));
row('scdf-wall-fire-rating', 'SCDF', 'medium', 'D', 'IfcWall', 'Wall fire rating', 'Every wall declares FireRating.', value('IfcWall', PS.wall, 'FireRating'));
row('scdf-slab-fire-rating', 'SCDF', 'medium', 'D', 'IfcSlab', 'Slab fire rating', 'Every slab declares FireRating.', value('IfcSlab', PS.slab, 'FireRating'));
row('scdf-occupant-load', 'SCDF', 'medium', 'D', 'IfcSpace', 'Occupant load factor', 'Every occupiable space declares OccupantLoad (persons / m²) — lots, stairs, toilets and service spaces excluded.', value('IfcSpace', PS.space, 'OccupantLoad', 'present', { not: ['gfa', 'parking', 'driveway', 'stair', 'toilet', 'refuse', 'carpark', 'loading'] }));
row('scdf-purpose-group', 'SCDF', 'high', 'D', 'IfcBuilding', 'Purpose group', 'The building declares its SCDF PurposeGroup.', value('IfcBuilding', PS.building, 'PurposeGroup'));
row('scdf-fire-engine-access', 'SCDF', 'medium', 'D', 'IfcSite', 'Fire engine accessway', 'The site declares FireEngineAccessway provision.', value('IfcSite', PS.site, 'FireEngineAccessway'));
row('scdf-stair-fire-rating', 'SCDF', 'medium', 'D', 'IfcStair', 'Stair fire rating', 'Exit stairs declare FireRating.', value('IfcStair', PS.stair, 'FireRating'));
row('scdf-column-fire-rating', 'SCDF', 'low', 'D', 'IfcColumn', 'Column fire rating', 'Structural columns declare FireRating.', value('IfcColumn', PS.column, 'FireRating'));
row('scdf-beam-fire-rating', 'SCDF', 'low', 'D', 'IfcBeam', 'Beam fire rating', 'Structural beams declare FireRating.', value('IfcBeam', PS.beam, 'FireRating'));
row('scdf-sprinklers', 'SCDF', 'high', 'C', 'IfcFireSuppressionTerminal', 'Sprinkler heads modelled', 'Sprinkler heads are present in the model.', presence('IfcFireSuppressionTerminal', { predefinedNot: 'HOSEREEL|FIREHYDRANT' }, { what: 'sprinkler heads' }));
row('scdf-fire-alarm', 'SCDF', 'high', 'C', 'IfcAlarm', 'Fire alarm devices', 'Manual call points / alarm devices are present.', presence('IfcAlarm', null, { what: 'fire alarm devices' }));
row('scdf-extinguishers', 'SCDF', 'medium', 'C', 'IfcFireSuppressionTerminal', 'Portable extinguishers', 'Portable fire extinguishers are modelled.', presence(['IfcFireSuppressionTerminal', 'IfcBuildingElementProxy', 'IfcFurnishingElement', 'IfcFurniture'], { text: 'extinguish' }, { what: 'fire extinguishers' }));
row('scdf-hose-reels', 'SCDF', 'medium', 'C', 'IfcFireSuppressionTerminal', 'Hose reels', 'Hose reels are modelled.', presence(['IfcFireSuppressionTerminal', 'IfcBuildingElementProxy'], { text: 'hose ?reel|HOSEREEL' }, { what: 'hose reels' }));
row('scdf-smoke-detectors', 'SCDF', 'medium', 'C', 'IfcSensor', 'Smoke / heat detectors', 'Smoke or heat detectors are modelled.', presence('IfcSensor', null, { what: 'smoke / heat detectors' }));
row('scdf-emergency-lighting', 'SCDF', 'medium', 'C', 'IfcLightFixture', 'Emergency lighting', 'Light fixtures declare EmergencyLighting.', value('IfcLightFixture', PS.light, 'EmergencyLighting'));
row('scdf-exit-signs', 'SCDF', 'low', 'C', 'IfcSign', 'Exit signage', 'Exit signs are modelled.', presence(['IfcSign', 'IfcLightFixture', 'IfcBuildingElementProxy'], { text: 'exit' }, { what: 'exit signs' }));
row('scdf-door-self-closing', 'SCDF', 'medium', 'C', 'IfcDoor', 'Fire door self-closing', 'Fire-rated doors declare SelfClosing = TRUE.', fn('scdf', 'selfClosing'));
row('scdf-fire-exit-flag', 'SCDF', 'high', 'C', 'IfcDoor', 'Fire exit door flag', 'Doors declare FireExit.', value('IfcDoor', PS.door, 'FireExit'));
row('scdf-door-smoke-stop', 'SCDF', 'low', 'C', 'IfcDoor', 'Smoke-stop door flag', 'Doors declare SmokeStop.', value('IfcDoor', PS.door, 'SmokeStop'));
row('scdf-compartment-wall', 'SCDF', 'low', 'C', 'IfcWall', 'Compartment wall flag', 'Walls declare Compartmentation.', value('IfcWall', PS.wall, 'Compartmentation'));
row('scdf-surface-spread', 'SCDF', 'low', 'C', 'IfcCovering', 'Surface spread of flame', 'Coverings declare SurfaceSpreadOfFlame class.', value('IfcCovering', PS.covering, 'SurfaceSpreadOfFlame'));
row('scdf-roof-fire-rating', 'SCDF', 'low', 'C', 'IfcRoof', 'Roof fire rating', 'Roofs declare FireRating.', value('IfcRoof', PS.roof, 'FireRating'));
row('scdf-window-fire-rating', 'SCDF', 'low', 'C', 'IfcWindow', 'Window fire rating', 'Windows declare FireRating.', value('IfcWindow', PS.window, 'FireRating'));
row('scdf-curtainwall-fire-rating', 'SCDF', 'low', 'C', 'IfcCurtainWall', 'Curtain wall fire rating', 'Curtain walls declare FireRating.', value('IfcCurtainWall', PS.curtain, 'FireRating'));
row('scdf-damper-fire-rating', 'SCDF', 'low', 'C', 'IfcDamper', 'Fire damper rating', 'Dampers declare FireRating.', value('IfcDamper', PS.damper, 'FireRating'));
row('scdf-firefighting-lift', 'SCDF', 'medium', 'C', 'IfcTransportElement', 'Fire-fighting lift', 'Lifts declare FireFightingLift.', value('IfcTransportElement', PS.transport, 'FireFightingLift'));
row('scdf-stair-pressurised', 'SCDF', 'low', 'C', 'IfcStair', 'Stair pressurisation', 'Exit stairs declare Pressurised.', value('IfcStair', PS.stair, 'Pressurised'));
row('scdf-refuge-floor', 'SCDF', 'low', 'C', 'IfcBuildingStorey', 'Refuge floor declared', 'Buildings above 40 storeys declare refuge floors.', fn('scdf', 'refugeFloor'));
row('scdf-corridor-egress-width', 'SCDF', 'medium', 'C', 'IfcSpace', 'Egress corridor width', 'Escape corridors are at least the minimum clear width.', fn('scdf', 'corridorEgress'), { inputs: true });
row('scdf-exit-capacity', 'SCDF', 'medium', 'C', 'IfcBuildingStorey', 'Exit capacity per storey', 'Total exit door width on each storey serves its occupant load.', fn('scdf', 'exitCapacity'));

// ============================ LTA (18 · 8 design) ============================
row('lta-parking-provision', 'LTA', 'high', 'D', 'IfcSpace', 'Car parking provision', 'Parking lots meet the provision ratio for the development GFA.', fn('lta', 'parking'), { inputs: true });
row('lta-accessible-lots', 'LTA', 'medium', 'D', 'IfcSpace', 'Accessible parking lots', 'Accessible lots meet the minimum share of total lots.', fn('lta', 'accessibleLots'), { inputs: true });
row('lta-driveway-width', 'LTA', 'high', 'D', 'IfcSpace', 'Driveway width', 'Driveways and aisles meet the minimum width.', fn('lta', 'drivewayWidth'), { inputs: true });
row('lta-ramp-gradient', 'LTA', 'high', 'D', 'IfcRamp', 'Vehicle ramp gradient', 'Vehicle ramps do not exceed the maximum gradient.', fn('lta', 'rampGradient'), { inputs: true });
row('lta-turning-radius', 'LTA', 'medium', 'D', 'IfcSpace', 'Driveway turning radius', 'Driveways declare a turning radius at least the minimum.', fn('lta', 'turningRadius'), { inputs: true });
row('lta-vehicle-access', 'LTA', 'medium', 'D', 'IfcSite', 'Vehicular access point', 'The site declares its VehicularAccessPoint.', value('IfcSite', PS.site, 'VehicularAccessPoint'));
row('lta-lot-dimensions', 'LTA', 'medium', 'D', 'IfcSpace', 'Parking lot dimensions', 'Car lots are at least 2.4 m × 4.8 m.', fn('lta', 'lotDimensions'));
row('lta-loading-bay', 'LTA', 'low', 'D', 'IfcSpace', 'Loading / unloading bay', 'A loading bay is provided for commercial use.', fn('lta', 'loadingBay'));
row('lta-carriageway-width', 'LTA', 'low', 'C', 'IfcSpace', 'Carriageway width declared', 'Carriageway spaces declare ClearWidth.', value('IfcSpace', PS.space, 'ClearWidth', 'present', { space: 'carriageway' }));
row('lta-carpark-headroom', 'LTA', 'medium', 'C', 'IfcSpace', 'Car park headroom', 'Car park spaces provide at least 2.2 m headroom.', fn('lta', 'carparkHeadroom'), { inputs: true });
row('lta-bicycle-parking', 'LTA', 'low', 'C', 'IfcSpace', 'Bicycle parking', 'Bicycle parking is provided.', presence('IfcSpace', { space: 'bicycle' }, { what: 'bicycle parking spaces', severityIfMissing: 'warn' }));
row('lta-lot-number', 'LTA', 'low', 'C', 'IfcSpace', 'Lot numbering', 'Parking lots declare LotNumber.', value('IfcSpace', PS.space, 'LotNumber', 'present', { space: 'parking' }));
row('lta-lot-type', 'LTA', 'low', 'C', 'IfcSpace', 'Lot type', 'Parking lots declare LotType (car / motorcycle / accessible …).', value('IfcSpace', PS.space, 'LotType', 'present', { space: 'parking' }));
row('lta-ramp-surface', 'LTA', 'low', 'C', 'IfcRamp', 'Ramp surface finish', 'Vehicle ramps declare a non-slip SurfaceFinish.', value('IfcRamp', PS.ramp, 'SurfaceFinish'));
row('lta-ramp-gradient-declared', 'LTA', 'low', 'C', 'IfcRamp', 'Ramp gradient declared', 'Ramps declare their design Gradient.', value('IfcRamp', PS.ramp, 'Gradient'));
row('lta-sightline', 'LTA', 'low', 'C', 'IfcSite', 'Access sightline', 'The site declares that access sightlines are clear.', value('IfcSite', PS.site, 'SightlineClear'));
row('lta-taxi-stand', 'LTA', 'low', 'C', 'IfcSpace', 'Pick-up / drop-off point', 'A pick-up / drop-off or taxi point is provided.', presence('IfcSpace', { space: 'taxi' }, { what: 'pick-up / drop-off spaces', severityIfMissing: 'info' }));
row('lta-ev-charging', 'LTA', 'low', 'C', 'IfcSpace', 'EV charging provision', 'EV-charging lots are provided.', presence(['IfcSpace', 'IfcElectricAppliance', 'IfcOutlet'], { space: 'ev' }, { what: 'EV charging provisions', severityIfMissing: 'info' }));

// ============================ NEA (12 · 5 design) ============================
row('nea-refuse-chamber', 'NEA', 'high', 'D', 'IfcSpace', 'Refuse chamber / bin centre', 'A refuse chamber or bin centre is provided.', fn('nea', 'refuseChamber'));
row('nea-bin-capacity', 'NEA', 'medium', 'D', 'IfcSpace', 'Refuse bin capacity', 'Refuse spaces declare BinCapacity sufficient for the development.', fn('nea', 'binCapacity'), { inputs: true });
row('nea-refuse-access', 'NEA', 'medium', 'D', 'IfcSpace', 'Refuse truck access', 'Refuse spaces declare VehicleAccessible.', value('IfcSpace', PS.space, 'VehicleAccessible', 'present', { space: 'refuse' }));
row('nea-toilet-ventilation', 'NEA', 'medium', 'D', 'IfcSpace', 'Toilet ventilation', 'Toilets declare natural or mechanical ventilation.', fn('nea', 'toiletVentilation'));
row('nea-kitchen-exhaust', 'NEA', 'low', 'D', 'IfcSpace', 'Kitchen exhaust provision', 'Kitchens / F&B spaces declare ExhaustProvision.', value('IfcSpace', PS.space, 'ExhaustProvision', 'present', { space: 'kitchen' }));
row('nea-refuse-chute', 'NEA', 'low', 'C', 'IfcSpace', 'Refuse chute', 'Refuse chutes are provided for high-rise residential.', presence(['IfcSpace', 'IfcBuildingElementProxy', 'IfcPipeSegment'], { text: 'chute' }, { what: 'refuse chutes', severityIfMissing: 'info' }));
row('nea-washing-point', 'NEA', 'low', 'C', 'IfcSpace', 'Refuse washing point', 'Refuse spaces declare WashingPoint.', value('IfcSpace', PS.space, 'WashingPoint', 'present', { space: 'refuse' }));
row('nea-floor-trap', 'NEA', 'low', 'C', 'IfcSpace', 'Refuse floor trap', 'Refuse spaces declare FloorTrap.', value('IfcSpace', PS.space, 'FloorTrap', 'present', { space: 'refuse' }));
row('nea-grease-trap', 'NEA', 'low', 'C', 'IfcInterceptor', 'Grease interceptor', 'F&B developments provide a grease interceptor.', fn('nea', 'greaseTrap'));
row('nea-cooling-tower', 'NEA', 'low', 'C', 'IfcCoolingTower', 'Cooling tower registration', 'Cooling towers present are flagged for NEA registration.', presence('IfcCoolingTower', null, { what: 'cooling towers', severityIfMissing: 'pass', informOnly: true }));
row('nea-roof-gutter', 'NEA', 'low', 'C', 'IfcRoof', 'Roof gutter fall (vector control)', 'Roofs declare GutterFall to avoid stagnant water.', value('IfcRoof', PS.roof, 'GutterFall'));
row('nea-noise-mitigation', 'NEA', 'low', 'C', 'IfcSite', 'Construction noise mitigation', 'The site declares NoiseMitigation measures.', value('IfcSite', PS.site, 'NoiseMitigation'));

// ============================ NPARKS (11 · 6 design) ============================
row('nparks-landscape-replacement', 'NPARKS', 'high', 'D', 'IfcSpace', 'Landscape replacement area', 'Landscape area is at least the replacement ratio of the plot area.', fn('nparks', 'landscapeArea'), { inputs: true, requires: ['IfcSpace', 'IfcGeographicElement'] });
row('nparks-green-verge', 'NPARKS', 'medium', 'D', 'IfcSite', 'Green verge width', 'The roadside green verge is at least the minimum width.', fn('nparks', 'greenVerge'), { inputs: true });
row('nparks-planting', 'NPARKS', 'medium', 'D', 'IfcGeographicElement', 'Planting modelled', 'Trees and planting are modelled as IfcGeographicElement.', presence('IfcGeographicElement', null, { what: 'planting elements' }));
row('nparks-tree-species', 'NPARKS', 'low', 'D', 'IfcGeographicElement', 'Tree species', 'Planting declares Species.', value('IfcGeographicElement', PS.geo, 'Species'));
row('nparks-tree-girth', 'NPARKS', 'low', 'D', 'IfcGeographicElement', 'Tree girth', 'Trees declare Girth.', value('IfcGeographicElement', PS.geo, 'Girth'));
row('nparks-rooftop-greenery', 'NPARKS', 'low', 'D', 'IfcSpace', 'Rooftop / sky-rise greenery', 'Roof-level landscaped spaces are provided.', fn('nparks', 'rooftop'));
row('nparks-soil-depth', 'NPARKS', 'low', 'C', 'IfcGeographicElement', 'Planter soil depth', 'Planting declares SoilDepth of at least 1.0 m.', value('IfcGeographicElement', PS.geo, 'SoilDepth', { min: 1.0, unit: 'm' }));
row('nparks-tree-conservation', 'NPARKS', 'low', 'C', 'IfcGeographicElement', 'Tree conservation status', 'Trees declare Conserved status.', value('IfcGeographicElement', PS.geo, 'Conserved'));
row('nparks-irrigation', 'NPARKS', 'low', 'C', 'IfcSpace', 'Irrigation provision', 'Landscape spaces declare IrrigationProvision.', value('IfcSpace', PS.space, 'IrrigationProvision', 'present', { space: 'planter' }));
row('nparks-sky-terrace', 'NPARKS', 'low', 'C', 'IfcSpace', 'Communal sky terrace', 'A communal sky terrace / garden is provided.', presence('IfcSpace', { space: 'roof' }, { what: 'sky terraces', severityIfMissing: 'info' }));
row('nparks-deck-drainage', 'NPARKS', 'low', 'C', 'IfcSlab', 'Landscape deck drainage', 'Landscape deck slabs declare Drainage.', value('IfcSlab', PS.slab, 'Drainage', 'present', { text: 'landscape|planter|deck' }));

// ============================ PUB (4 · 2 design) ============================
row('pub-platform-level', 'PUB', 'high', 'D', 'IfcBuildingStorey', 'Minimum platform level', 'Ground floor platform level is at or above the minimum (mSHD).', fn('pub', 'platformLevel'), { inputs: true });
row('pub-crest-level', 'PUB', 'high', 'D', 'IfcRamp', 'Basement entrance crest level', 'Basement ramp crest level is at or above the minimum (mSHD).', fn('pub', 'crestLevel'), { inputs: true });
row('pub-drainage-terminals', 'PUB', 'medium', 'C', 'IfcFlowTerminal', 'Drainage terminals modelled', 'Surface water drainage inlets / outlets are modelled.', presence(['IfcFlowTerminal', 'IfcWasteTerminal', 'IfcPipeSegment', 'IfcStackTerminal'], null, { what: 'drainage terminals' }));
row('pub-hydraulic-coefficient', 'PUB', 'medium', 'C', 'IfcFlowTerminal', 'Hydraulic verification parameter', 'Drainage terminals declare HydraulicCoefficient.', value(['IfcFlowTerminal', 'IfcWasteTerminal', 'IfcStackTerminal'], PS.drain, 'HydraulicCoefficient'));

// ============================ IFC-SG (8 · 4 design) ============================
row('ifcsg-schema', 'IFC-SG', 'high', 'D', 'IfcProject', 'IFC schema version', 'Model is exported in IFC4 (Reference View / IFC-SG) as required by CORENET X.', fn('gateway', 'schema'));
row('ifcsg-pset-mapping', 'IFC-SG', 'high', 'D', 'IfcProduct', 'IFC-SG property mapping coverage', 'Elements carry the SGPset_* property sets of the IFC-SG mapping.', fn('gateway', 'psetMapping'));
row('ifcsg-space-geometry', 'IFC-SG', 'high', 'D', 'IfcSpace', 'Space geometry', 'Every space has a closed, non-zero body with measurable floor area.', fn('space-geometry', 'geometry'));
row('ifcsg-gateway-applicability', 'IFC-SG', 'medium', 'D', 'IfcProduct', 'Gateway applicability', 'Reports which components the selected gateway rules apply to, and which are absent.', fn('gateway', 'applicability'));
row('ifcsg-guid-unique', 'IFC-SG', 'high', 'C', 'IfcProduct', 'Unique GlobalIds', 'Every element GlobalId is unique.', fn('gateway', 'guidUnique'));
row('ifcsg-spatial-containment', 'IFC-SG', 'medium', 'C', 'IfcProduct', 'Spatial containment', 'Every physical element is contained in a building storey.', fn('gateway', 'containment'));
row('ifcsg-space-overlap', 'IFC-SG', 'medium', 'C', 'IfcSpace', 'Space overlaps', 'Spaces on the same storey do not overlap.', fn('space-geometry', 'overlap'));
row('ifcsg-space-area-consistency', 'IFC-SG', 'medium', 'C', 'IfcSpace', 'Declared vs modelled area', 'Declared space areas agree with the modelled geometry within 5%.', fn('space-geometry', 'areaConsistency'));

export const MANIFEST = ROWS;
export const AUTHORITIES = ['BCA', 'URA', 'SCDF', 'LTA', 'NEA', 'NPARKS', 'PUB', 'IFC-SG'];
export const AUTHORITY_NAME = {
  BCA: 'Building and Construction Authority', URA: 'Urban Redevelopment Authority', SCDF: 'Singapore Civil Defence Force',
  LTA: 'Land Transport Authority', NEA: 'National Environment Agency', NPARKS: 'National Parks Board',
  PUB: "PUB, Singapore's National Water Agency", 'IFC-SG': 'IFC-SG Industry Mapping (CORENET X)',
};
export const AUTHORITY_FOCUS = {
  BCA: 'Building code & setbacks', URA: 'Planning & GFA accounting', SCDF: 'Fire safety', LTA: 'Vehicular access & parking',
  NEA: 'Pollution control & refuse', NPARKS: 'Landscape & greenery', PUB: 'Drainage & water', 'IFC-SG': 'Property mapping & geometry',
};
export const PRIORITIES = ['high', 'medium', 'low'];
export const GATEWAYS = { design: 'Design Gateway', construction: 'Construction Gateway' };

export const rulesFor = (gateway) => MANIFEST.filter((r) => r.gateways.includes(gateway));
export const ruleById = new Map(MANIFEST.map((r) => [r.id, r]));
