import { describe, it, expect } from 'vitest';
import {
  isReadyToLoad,
  isSameImage,
} from '../../../features/images/imageNames';

const DIGEST = `sha256:${'a'.repeat(64)}`;

describe('isReadyToLoad', () => {
  it.each([
    ['a tag', 'shop-api:dev'],
    ['a version tag', 'myco/api:1.0.2-rc.1'],
    ['a tag that only starts with latest', 'shop-api:latest-dev'],
    ['a registry with a port, and a tag', 'localhost:5000/api:1.0'],
  ])('accepts an image with %s', (_label, image) => {
    expect(isReadyToLoad(image)).toBe(true);
  });

  it.each([
    ['the name of a service without image:', 'api'],
    ['no tag', 'myco/api'],
    ['the latest tag', 'shop-api:latest'],
    ['a registry with a port, and no tag', 'localhost:5000/api'],
    ['a registry with a port, and the latest tag', 'localhost:5000/api:latest'],
    ['a digest', `shop/api@${DIGEST}`],
    ['a tag and a digest', `localhost:5000/api:1.0@${DIGEST}`],
    ['a tag that is still a variable', 'shop-api:${TAG:-latest}'],
  ])('refuses an image with %s', (_label, image) => {
    expect(isReadyToLoad(image)).toBe(false);
  });
});

describe('isSameImage', () => {
  it.each([
    ['api:dev', 'api:dev'],
    ['api', 'api:latest'],
    ['api:dev', 'docker.io/library/api:dev'],
    ['api:dev', 'docker.io/api:dev'],
    ['shop/api:dev', 'docker.io/shop/api:dev'],
    ['localhost/api', 'localhost/api:latest'],
    ['localhost:5000/api', 'localhost:5000/api:latest'],
    [`api@${DIGEST}`, `docker.io/library/api@${DIGEST}`],
  ])('takes %s and %s for the same', (one, other) => {
    expect(isSameImage(one, other)).toBe(true);
    expect(isSameImage(other, one)).toBe(true);
  });

  it.each([
    ['api:dev', 'api:v1'],
    ['api:dev', 'shop/api:dev'],
    ['api:dev', 'localhost:5000/api:dev'],
    ['ghcr.io/shop/api:dev', 'shop/api:dev'],
    ['api', 'api2'],
  ])('tells %s from %s', (one, other) => {
    expect(isSameImage(one, other)).toBe(false);
  });
});
