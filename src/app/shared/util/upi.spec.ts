import { maskUpi, shownUpi } from './upi';

describe('UPI mask', () => {
  it('masks like the server', () => {
    expect(maskUpi('rahul@okaxis')).toBe('ra••••@okaxis');
    expect(maskUpi('ab@ybl')).toBe('a••••@ybl');
    expect(maskUpi('')).toBeNull();
    expect(maskUpi(null)).toBeNull();
  });

  it('prefers the server mask and never shows a full ID', () => {
    expect(shownUpi({ upiId: null, upiMasked: 'si••••@okaxis' })).toBe('si••••@okaxis');
    expect(shownUpi({ upiId: 'sima@okaxis' })).toBe('si••••@okaxis');
    expect(shownUpi(null)).toBeNull();
  });
});
