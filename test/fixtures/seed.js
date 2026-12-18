/** Fixed catalog the API tests run against; independent of the live demo shop. */
export const seed = {
  shop: {
    handle: 'kona-thrift',
    name: 'Kona Thrift',
    city: 'Nairobi',
    whatsapp: '254000000000'
  },
  items: [
    {
      id: 'denimjkt90',
      photo: 'denim-jacket.jpg',
      title: '90s stonewash denim jacket',
      category: 'jacket',
      audience: 'mens',
      priceKES: 1800,
      labelSystem: 'LETTER',
      labelSize: 'M',
      pitToPit: 62,
      length: 66,
      condition: 'good'
    },
    {
      id: 'floralwrap',
      photo: 'floral-dress.jpg',
      title: 'Floral wrap midi dress',
      category: 'dress',
      audience: 'womens',
      priceKES: 1500,
      labelSystem: 'UK',
      labelSize: '12',
      pitToPit: 46,
      waistFlat: 36,
      hipsFlat: 50,
      length: 118,
      condition: 'like new',
      stretch: 'some',
      adjustable: 'wrap'
    },
    {
      id: 'creamknit1',
      photo: 'cream-knit.jpg',
      title: 'Chunky cream knit sweater',
      category: 'top',
      audience: 'womens',
      priceKES: 1200,
      labelSystem: 'LETTER',
      labelSize: 'L',
      pitToPit: 57,
      length: 64,
      condition: 'good',
      stretch: 'some'
    },
    {
      id: 'blktrouser',
      photo: 'black-trousers.jpg',
      title: 'Black high-waist trousers',
      category: 'trousers',
      audience: 'womens',
      priceKES: 950,
      labelSystem: 'EU',
      labelSize: '38',
      waistFlat: 35,
      hipsFlat: 49,
      length: 100,
      condition: 'good'
    },
    {
      id: 'stripeshrt',
      photo: 'striped-shirt.jpg',
      title: 'Blue striped cotton shirt',
      category: 'top',
      audience: 'mens',
      priceKES: 700,
      labelSystem: 'UK',
      labelSize: '40',
      pitToPit: 54,
      length: 76,
      condition: 'like new'
    },
    {
      id: 'satinskirt',
      photo: 'satin-skirt.jpg',
      title: 'Pleated satin midi skirt',
      category: 'skirt',
      audience: 'womens',
      priceKES: 1100,
      labelSystem: 'US',
      labelSize: '6',
      waistFlat: 34,
      hipsFlat: 55,
      length: 75,
      condition: 'good',
      adjustable: 'elastic'
    },
    {
      id: 'bikerjkt10',
      photo: 'biker-jacket.jpg',
      title: 'Faux-leather biker jacket',
      category: 'jacket',
      audience: 'womens',
      priceKES: 2800,
      labelSystem: 'UK',
      labelSize: '10',
      pitToPit: 48,
      length: 52,
      condition: 'well loved'
    },
    {
      id: 'fadedtee01',
      photo: 'faded-tee.jpg',
      title: 'Faded graphic tee',
      category: 'top',
      audience: 'mens',
      priceKES: 450,
      labelSystem: 'LETTER',
      labelSize: 'L',
      pitToPit: 55,
      length: 72,
      condition: 'well loved',
      stretch: 'some'
    }
  ]
};
