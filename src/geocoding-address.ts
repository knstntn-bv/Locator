export interface AddressComponents {
  city?: string; town?: string; village?: string;
  district?: string; suburb?: string;
  street?: string; housenumber?: string; result_type?: string;
}
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';

// Deliberately exclude formatted/address_line*: they may contain country, postcode or venue name.
export function geocodedAddress(place: AddressComponents): string | null {
  const street = text(place.street);
  if (!street || ['city', 'suburb', 'district', 'postcode', 'county', 'state', 'country'].includes(place.result_type ?? '')) return null;
  const city = text(place.city) || text(place.town) || text(place.village);
  const district = text(place.district) || text(place.suburb);
  return [city, district.toLocaleLowerCase() === city.toLocaleLowerCase() ? '' : district, street, text(place.housenumber)].filter(Boolean).join(', ');
}

export function addressToFill(existing: string, emptyBeforeSearch: boolean, place: AddressComponents): string | null {
  return emptyBeforeSearch && !existing.trim() ? geocodedAddress(place) : null;
}
