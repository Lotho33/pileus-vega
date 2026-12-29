import {monochromeSvg, padSvg} from '../src/core/svgMono';

describe('monochromeSvg', () => {
  it('paints every color with currentColor, keeps none', () => {
    const out = monochromeSvg(
      '<svg viewBox="0 0 24 24"><path fill="#e11d48" stroke=\'red\' d="M0 0"/><rect fill="none" style="fill:#fff;opacity:.5"/><stop stop-color="#000"/></svg>',
    );
    expect(out).toContain('<svg viewBox="0 0 24 24" fill="currentColor">');
    expect(out).toContain('fill="currentColor" stroke=\'currentColor\'');
    expect(out).toContain('fill="none"');
    expect(out).toContain('style="fill:currentColor;opacity:.5"');
    expect(out).toContain('stop-color="currentColor"');
    expect(out).not.toMatch(/#e11d48|red|#fff|#000/);
  });

  it('leaves an explicit root fill alone', () => {
    expect(monochromeSvg('<svg fill="none"><path/></svg>')).toBe('<svg fill="none"><path/></svg>');
  });
});

describe('padSvg', () => {
  it('leaves air on every side, whatever the origin of the drawing', () => {
    expect(padSvg('<svg viewBox="10 11 50 50" fill="none"><path/></svg>', 0.1)).toBe(
      '<svg viewBox="5 6 60 60" fill="none"><path/></svg>',
    );
    // Not square: the same air all round.
    expect(padSvg("<svg viewBox='0,0,100,50'/>", 0.1)).toBe('<svg viewBox="-10 -10 120 70"/>');
  });

  it('goes by width and height without a viewBox, and leaves alone what it cannot read', () => {
    expect(padSvg('<svg width="20" height="20"/>', 0.1)).toContain('viewBox="-2 -2 24 24"');
    expect(padSvg('<svg><path/></svg>', 0.1)).toBe('<svg><path/></svg>');
    expect(padSvg('', 0.1)).toBe('');
  });

  // Vega cut a masked logo at its outline, half a line short on every side.
  it('opens the masks to the whole drawing, not one with its own area', () => {
    const out = padSvg(
      '<svg viewBox="0 0 50 50"><mask id="a" stroke-width="2"></mask><mask id="b" width="9"></mask></svg>',
      0.1,
    );
    expect(out).toContain(
      '<mask id="a" stroke-width="2" maskUnits="userSpaceOnUse" x="-5" y="-5" width="60" height="60">',
    );
    expect(out).toContain('<mask id="b" width="9">');
  });
});
