import type { PlanetId } from '../simulation/types';
import type { Color } from './pixel';

export interface TerrainPalette {
  deep: Color[];
  water: Color[];
  foam: Color;
  sand: Color[];
  grass: Color[];
  fertile: Color[];
  forestFloor: Color[];
  rock: Color[];
  mountain: Color[];
  peak: Color[];
  ore: Color;
  aquifer: Color;
  /** Speckles that mark fertile soil (blossoms, moss). */
  blossom: Color[];
  /** Colour of the void around the playable island. */
  background: Color;
}

export const TERRAIN_PALETTES: Record<PlanetId, TerrainPalette> = {
  aster: {
    deep: [0x0b2238, 0x0e2b45, 0x123553],
    water: [0x123553, 0x174566, 0x1d5a7c, 0x2a7393, 0x3d8ca5],
    foam: 0xb8dcd8,
    sand: [0x9c8457, 0xb59c66, 0xcdb67c, 0xe0cf98],
    grass: [0x2b5427, 0x386a2e, 0x4a7d35, 0x5f9340, 0x7daa50],
    fertile: [0x2f5a1c, 0x3f7022, 0x55882a, 0x6f9e34, 0x8cb442],
    forestFloor: [0x1b3720, 0x234428, 0x2c5230, 0x386236],
    rock: [0x47433d, 0x5c574e, 0x756e62, 0x8f8778, 0xaaa18f],
    mountain: [0x302c2b, 0x45403c, 0x5c5650, 0x787168, 0x968e82, 0xb7afa2],
    peak: [0xb4bec4, 0xd5dee2, 0xf1f6f6],
    ore: 0xd9823b,
    aquifer: 0x6fd0e6,
    blossom: [0xe8d860, 0xf4f0d0, 0xd88ac8],
    background: 0x0b2238,
  },
  vesper: {
    deep: [0x0f2430, 0x13303a, 0x173b44],
    water: [0x173b44, 0x1c4a52, 0x24626a, 0x2f7a7c, 0x3f938e],
    foam: 0xdfe7d6,
    sand: [0xa88d78, 0xbfa58e, 0xd5bfa6, 0xe8d8c2],
    grass: [0x6d3726, 0x82442c, 0x985333, 0xad653d, 0xc07b4b],
    fertile: [0x3e3a1e, 0x4c4a22, 0x5c5c28, 0x6e6e30, 0x82823a],
    forestFloor: [0x522a20, 0x613225, 0x723c2a, 0x824730],
    rock: [0x432526, 0x56302e, 0x6c3e39, 0x834e46, 0x9b6356],
    mountain: [0x341d22, 0x4a2a2c, 0x613834, 0x7c4a3f, 0x985c4b, 0xb6735c],
    peak: [0xc58866, 0xdba27c, 0xeec194],
    ore: 0xf0a13a,
    aquifer: 0x7fe3d4,
    blossom: [0x9ad06a, 0x6ac0b0, 0xc8e070],
    background: 0x0f2430,
  },
};

export interface PlanetLook {
  /** Equirectangular surface colours. */
  ocean: Color[];
  land: Color[];
  highland: Color[];
  ice: Color;
  cloud: Color;
  atmosphere: Color;
  cityLight: Color;
  landThreshold: number;
  cloudCover: number;
  iceLatitude: number;
}

export const PLANET_LOOKS: Record<PlanetId, PlanetLook> = {
  aster: {
    ocean: [0x0c2742, 0x123a5c, 0x1a5078, 0x2a6a90],
    land: [0x2c4f26, 0x3e6a31, 0x5a8640, 0x8aa45a],
    highland: [0x5a5248, 0x7a7062, 0x9c917e, 0xc0b6a0],
    ice: 0xe8f0f2,
    cloud: 0xf2f6f6,
    atmosphere: 0x7cc4ee,
    cityLight: 0xffd36a,
    landThreshold: 0.52,
    cloudCover: 0.645,
    iceLatitude: 0.78,
  },
  vesper: {
    ocean: [0x14343c, 0x1c4a52, 0x286066, 0x3a7a78],
    land: [0x6a3322, 0x8c4a2c, 0xb0643a, 0xcf8a55],
    highland: [0x4a2a2a, 0x66383a, 0x8a5048, 0xae6e5a],
    ice: 0xf1e2d0,
    cloud: 0xe9c9a6,
    atmosphere: 0xe8a070,
    cityLight: 0xffe08a,
    landThreshold: 0.36,
    cloudCover: 0.77,
    iceLatitude: 0.86,
  },
};
