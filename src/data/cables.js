/**
 * RONIN-ISR — Curated Global Submarine Fiber-Optic Backbone Corridors
 * Represents major transoceanic & strategic chokepoint subsea cable routes.
 */

export const SUBMARINE_CABLES = [
  {
    id: 'marea',
    name: 'MAREA',
    region: 'Trans-Atlantic',
    capacityTbps: 200,
    chokepoint: 'Virginia Beach — Bilbao',
    coords: [
      [36.85, -75.98],
      [38.5, -62.0],
      [40.8, -42.0],
      [42.4, -20.0],
      [43.36, -3.01]
    ]
  },
  {
    id: 'grace-hopper',
    name: 'Grace Hopper',
    region: 'Trans-Atlantic',
    capacityTbps: 352,
    chokepoint: 'New York — Bude (UK) / Bilbao',
    coords: [
      [40.76, -72.95],
      [43.2, -55.0],
      [46.8, -36.0],
      [49.4, -18.0],
      [50.83, -4.55]
    ]
  },
  {
    id: 'havfrue',
    name: 'HAVFRUE / AEC-2',
    region: 'North Atlantic',
    capacityTbps: 108,
    chokepoint: 'New Jersey — Denmark / Norway',
    coords: [
      [40.15, -74.03],
      [45.5, -52.0],
      [52.8, -32.0],
      [57.2, -12.0],
      [56.0, 8.12]
    ]
  },
  {
    id: 'seamewe5',
    name: 'SEA-ME-WE 5',
    region: 'Europe — Red Sea — Asia',
    capacityTbps: 24,
    chokepoint: 'Suez Canal / Bab el-Mandeb / Strait of Malacca',
    coords: [
      [43.12, 5.93],
      [37.5, 15.1],
      [31.2, 29.9],
      [29.96, 32.55],
      [21.5, 39.1],
      [12.6, 43.3],
      [13.0, 52.0],
      [19.0, 64.0],
      [6.9, 79.85],
      [5.5, 95.3],
      [1.35, 103.82]
    ]
  },
  {
    id: 'peace',
    name: 'PEACE Cable',
    region: 'Europe — East Africa — Pakistan',
    capacityTbps: 96,
    chokepoint: 'Marseille — Suez — Djibouti — Karachi',
    coords: [
      [43.3, 5.37],
      [35.2, 18.0],
      [31.25, 32.3],
      [22.0, 38.0],
      [11.58, 43.15],
      [14.5, 54.0],
      [24.86, 67.01]
    ]
  },
  {
    id: 'faster',
    name: 'FASTER',
    region: 'Trans-Pacific',
    capacityTbps: 60,
    chokepoint: 'Oregon — Shima / Chikura (Japan)',
    coords: [
      [43.11, -124.41],
      [45.5, -142.0],
      [46.8, -165.0],
      [44.5, 172.0],
      [39.8, 154.0],
      [34.97, 139.95]
    ]
  },
  {
    id: 'jupiter',
    name: 'JUPITER',
    region: 'Trans-Pacific',
    capacityTbps: 60,
    chokepoint: 'Los Angeles — Japan — Philippines',
    coords: [
      [33.86, -118.4],
      [35.0, -140.0],
      [36.2, -168.0],
      [35.8, 165.0],
      [34.33, 136.83],
      [24.5, 129.0],
      [14.1, 122.95]
    ]
  },
  {
    id: 'sjc',
    name: 'SJC (South-East Asia Japan)',
    region: 'East / SE Asia',
    capacityTbps: 28,
    chokepoint: 'Luzon Strait / South China Sea',
    coords: [
      [34.97, 139.95],
      [26.5, 127.8],
      [22.28, 114.16],
      [15.5, 115.5],
      [7.8, 108.5],
      [1.35, 103.82]
    ]
  },
  {
    id: 'southern-cross',
    name: 'Southern Cross NEXT',
    region: 'South Pacific',
    capacityTbps: 72,
    chokepoint: 'Sydney — Auckland — Fiji — Los Angeles',
    coords: [
      [-33.87, 151.21],
      [-36.85, 174.76],
      [-18.14, 178.44],
      [2.0, -158.0],
      [21.3, -157.85],
      [33.86, -118.4]
    ]
  },
  {
    id: '2africa-west',
    name: '2Africa (West Corridor)',
    region: 'Europe — West Africa — Cape',
    capacityTbps: 180,
    chokepoint: 'UK — Lisbon — Lagos — Cape Town',
    coords: [
      [50.83, -4.55],
      [38.72, -9.14],
      [28.1, -15.4],
      [14.69, -17.44],
      [5.55, -0.2],
      [6.45, 3.39],
      [-8.83, 13.23],
      [-33.92, 18.42]
    ]
  },
  {
    id: '2africa-east',
    name: '2Africa (East Corridor)',
    region: 'Cape — East Africa — Red Sea',
    capacityTbps: 180,
    chokepoint: 'Cape Town — Mombasa — Djibouti',
    coords: [
      [-33.92, 18.42],
      [-29.85, 31.02],
      [-15.0, 41.2],
      [-4.04, 39.67],
      [2.05, 45.32],
      [11.58, 43.15]
    ]
  },
  {
    id: 'ellalink',
    name: 'EllaLink',
    region: 'South Atlantic',
    capacityTbps: 100,
    chokepoint: 'Sines (Portugal) — Fortaleza (Brazil)',
    coords: [
      [37.95, -8.87],
      [28.0, -17.5],
      [14.9, -23.5],
      [4.5, -31.0],
      [-3.72, -38.54]
    ]
  },
  {
    id: 'curie',
    name: 'Curie',
    region: 'East Pacific',
    capacityTbps: 72,
    chokepoint: 'Los Angeles — Panama — Valparaiso',
    coords: [
      [33.86, -118.4],
      [20.5, -108.0],
      [8.98, -79.52],
      [-6.0, -82.5],
      [-33.05, -71.62]
    ]
  },
  {
    id: 'monet',
    name: 'Monet',
    region: 'Americas Atlantic',
    capacityTbps: 64,
    chokepoint: 'Boca Raton — Fortaleza — Santos',
    coords: [
      [26.36, -80.08],
      [18.5, -65.0],
      [6.5, -48.0],
      [-3.72, -38.54],
      [-23.96, -46.33]
    ]
  },
  {
    id: 'indigo',
    name: 'INDIGO West / Central',
    region: 'Indian Ocean — Australia',
    capacityTbps: 36,
    chokepoint: 'Singapore — Jakarta — Perth — Sydney',
    coords: [
      [1.35, 103.82],
      [-6.17, 106.82],
      [-18.0, 108.5],
      [-31.95, 115.86],
      [-36.5, 136.0],
      [-33.87, 151.21]
    ]
  },
  {
    id: 'farice',
    name: 'FARICE-1 / DANICE',
    region: 'GIUK Gap',
    capacityTbps: 30,
    chokepoint: 'GIUK Gap — Iceland — Scotland / Denmark',
    coords: [
      [64.15, -21.94],
      [62.01, -6.77],
      [58.5, -3.1]
    ]
  },
  {
    id: 'svalbard',
    name: 'Svalbard Undersea Cable',
    region: 'High Arctic',
    capacityTbps: 20,
    chokepoint: 'Harstad (Norway) — Longyearbyen (SvalSat)',
    coords: [
      [68.8, 16.54],
      [73.5, 15.8],
      [78.22, 15.63]
    ]
  }
];
