// ez-tree loads its own bark and leaf images at import time; GENESIS loads them through its asset library instead
// (src/trees.js), so the build swaps that module for this stub and the generator only produces geometry.
import * as THREE from "three";
const none = new THREE.Texture();
export function getBarkTexture() { return none; }
export function getLeafTexture() { return none; }
