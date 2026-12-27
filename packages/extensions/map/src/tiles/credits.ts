// SPDX-License-Identifier: GPL-3.0-or-later

// Whom a map with heights from Mapterhorn must name (docs/adr/0088-finer-heights.md).
// Mapterhorn asks for nothing itself; those it has the heights from do, each on the land
// it has measured, also in the coarser tiles, which are made of the finest there is. Read
// in the licences it gives with each source, https://mapterhorn.com/attribution, on
// 2026-12-27. That page is named too: it has all of them, and their licences.

import type { DataSource } from "../model.ts";

/** Those who have measured a country, or a part of it. */
interface Measured {
  /** The areas of the map data it is about, by their ids. */
  readonly areas: readonly string[];
  /** Only what is inside this: west, south, east and north. */
  readonly within?: readonly [number, number, number, number];
  /** What is to be written, and under which licence; none where nobody has to be named. */
  readonly credits: readonly (readonly [credit: string, license: string])[];
  /** Some of the land is not measured by them, and is from Copernicus. */
  readonly isPartial?: true;
}

const BY = "CC-BY-4.0";

/** The first that a place is in counts. */
const MEASURED: readonly Measured[] = [
  {
    areas: ["c:NOR"],
    within: [4, 57, 32, 72],
    credits: [["© Kartverket", BY]],
  },
  {
    areas: ["c:NOR"],
    within: [10, 74, 35, 81.5],
    credits: [["© Norwegian Polar Institute", BY]],
  },
  // Dedicated to the public domain, or made by the government of the United States.
  { areas: ["c:SWE", "c:LUX", "c:ISR"], credits: [] },
  { areas: ["c:USA"], within: [-125, 24, -66, 49.6], credits: [] },
  { areas: ["c:USA"], credits: [], isPartial: true },
  { areas: ["c:FIN", "c:ALA"], credits: [["© National Land Survey of Finland", BY]] },
  { areas: ["c:DNK"], credits: [["© Klimadatastyrelsen", BY]] },
  { areas: ["c:GRL"], credits: [["© Klimadatastyrelsen", BY]], isPartial: true },
  { areas: ["c:FRO"], credits: [["© Umhvørvisstovan", "Open Government Data"]] },
  { areas: ["c:ISL"], credits: [["© Natural Science Institute of Iceland", BY]] },
  {
    areas: ["c:EST"],
    credits: [
      [
        "Elevation data 2021-2024, Republic of Estonia Land and Spatial Development Board",
        "Estonian open data licence",
      ],
    ],
  },
  {
    areas: ["c:LVA"],
    credits: [["© Latvijas Ģeotelpiskās informācijas aģentūra", BY]],
  },
  { areas: ["c:POL"], credits: [["© GUGiK", "Open Government Data"]] },
  { areas: ["c:CZE"], credits: [["© ČÚZK", BY]] },
  { areas: ["c:SVK"], credits: [["© ÚGKK SR", BY]] },
  { areas: ["c:SVN"], credits: [["© ARSO", BY]] },
  // The states and regions of these have their own as well: those are on the page.
  { areas: ["c:AUT"], credits: [["© BEV", BY]] },
  { areas: ["c:DEU"], credits: [["© GeoBasis-DE", "dl-de/by-2-0"]] },
  { areas: ["c:ITA"], credits: [["© INGV (TINITALY)", BY]] },
  { areas: ["c:CHE"], credits: [["© swisstopo", "Open Government Data"]] },
  {
    areas: ["c:LIE"],
    credits: [["© swisstopo", "Open Government Data"]],
    isPartial: true,
  },
  {
    areas: ["c:BEL"],
    credits: [
      ["© Digitaal Vlaanderen", "Modellicentie gratis hergebruik"],
      ["© Service public de Wallonie", BY],
    ],
    isPartial: true,
  },
  { areas: ["c:NLD"], credits: [["© AHN", BY]], isPartial: true },
  { areas: ["c:FRA", "c:SPM", "d:mayotte"], credits: [["© IGN", "etalab-2.0"]] },
  { areas: ["c:ESP"], credits: [["CC-BY 4.0 scne.es", BY]] },
  { areas: ["c:PRT"], credits: [["© Direção-Geral do Território", BY]], isPartial: true },
  {
    areas: ["c:GBR"],
    credits: [
      [
        "Contains public sector information licensed under the Open Government Licence v3.0",
        "OGL-UK-3.0",
      ],
    ],
    isPartial: true,
  },
  {
    areas: ["c:CYP"],
    credits: [["© Department of Lands and Surveys, Cyprus", BY]],
    isPartial: true,
  },
  { areas: ["c:ROU"], credits: [["© geoportal.gov.ro", "OGL-ROU-1.0"]], isPartial: true },
  {
    areas: ["c:RWA"],
    credits: [["© National Land Authority, Rwanda", BY]],
  },
  {
    areas: ["c:JPN"],
    credits: [["© Geospatial Information Authority of Japan", "GSI Content Use Terms"]],
  },
  {
    areas: ["d:taiwan"],
    credits: [["© Department of Land Administration, Taiwan", "OGDL-Taiwan-1.0"]],
  },
  {
    areas: ["c:AUS"],
    within: [143.5, -44, 149, -39.2],
    credits: [["© State of Tasmania", "CC-BY-3.0"]],
    isPartial: true,
  },
  { areas: ["c:AUS"], credits: [["© Geoscience Australia", BY]], isPartial: true },
  {
    areas: ["c:NZL"],
    credits: [["© Toitū Te Whenua Land Information New Zealand", BY]],
    isPartial: true,
  },
  {
    areas: ["c:CAN"],
    credits: [
      [
        "Contains information licensed under the Open Government Licence – Canada",
        "OGL-Canada-2.0",
      ],
    ],
    isPartial: true,
  },
];

/** All other land. The words are the licence's own, for what is made of the heights. */
export const COPERNICUS: DataSource = {
  name: "Copernicus WorldDEM-30",
  license: "Copernicus full, free and open licence",
  credit:
    "Produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved",
  required: true,
};

/** Where all the sources are, with their licences. */
const PAGE = "mapterhorn.com/attribution";
/**
 * More agencies than this are not named one by one on a map: the page names them, which
 * their licences allow, as Mapterhorn's own example does.
 */
const MOST_NAMED = 4;

export interface PlaceIn {
  readonly longitude: number;
  readonly latitude: number;
  /** The country or disputed area it is in. */
  readonly area: string;
}

/** The sources of the heights at some places on land. */
export function heightCredits(places: Iterable<PlaceIn>): readonly DataSource[] {
  const found = new Map<string, DataSource>();
  let isCopernicus = false;
  for (const { longitude: x, latitude: y, area } of places) {
    const measured = MEASURED.find(
      ({ areas, within: [west, south, east, north] = [-180, -90, 180, 90] }) =>
        areas.includes(area) && x >= west && x <= east && y >= south && y <= north,
    );
    isCopernicus ||= measured === undefined || measured.isPartial === true;
    for (const [credit, license] of measured?.credits ?? [])
      found.set(credit, {
        name: credit.replace(/^© /, ""),
        license,
        credit,
        required: true,
      });
  }
  const named = [...found.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
  const required = named.length > 0 || isCopernicus ? { required: true as const } : {};
  return [
    ...(named.length > MOST_NAMED ? [] : named),
    ...(isCopernicus ? [COPERNICUS] : []),
    {
      name: "Mapterhorn",
      license: `See ${PAGE}`,
      credit: `Mapterhorn, ${PAGE}`,
      ...required,
    },
  ];
}
