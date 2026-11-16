"""Public hair salons in Gandhinagar and Ahmedabad.

Shop pins are used when a listing or OpenStreetMap published them.
Other pins sit in the named neighbourhood. Hours are on the 30-minute grid.
A missing open time uses 10:00-21:00. Prices are a starter menu an owner
can edit, except where a public menu price is passed in. Stars follow the
public rating. The review count stays at 10, or 0 when no public star was found.
"""


def _services(haircut=400, beard=200, color=1500, style=700, spa=None, beard_name="Beard trim", extra=None, haircut_min=30):
    rows = [
        {"id": "haircut", "name": "Haircut", "category": "Haircut", "price_inr": haircut, "duration_min": haircut_min},
        {"id": "beard", "name": beard_name, "category": "Beard", "price_inr": beard, "duration_min": 20},
        {"id": "color", "name": "Color", "category": "Color", "price_inr": color, "duration_min": 90},
    ]
    if extra:
        rows.append(extra)
    elif spa is not None:
        rows.append({"id": "spa", "name": "Hair spa", "category": "Spa", "price_inr": spa, "duration_min": 60})
    else:
        rows.append({"id": "style", "name": "Blowdry", "category": "Styling", "price_inr": style, "duration_min": 60})
    return rows


def _salon(name, tagline, address, area, lat, lng, open_time="10:00", close_time="21:00", chairs=4, rating=None, **services):
    rating_sum, rating_count = (0, 0) if rating is None else (int(round(rating * 10)), 10)
    return {
        "name": name,
        "tagline": tagline,
        "address": address,
        "area": area,
        "lat": lat,
        "lng": lng,
        "chairs": chairs,
        "open_time": open_time,
        "close_time": close_time,
        "services": _services(**services),
        "rating_sum": rating_sum,
        "rating_count": rating_count,
    }


# Gandhinagar. Unlock uses its OpenStreetMap pin. The rest use the neighbourhood.
_GANDHINAGAR = [
    _salon(
        "Unlock The Salon",
        "Unisex salon near Reliance Cross Road",
        "Near Reliance Cross Road, Kudasan, Gandhinagar, Gujarat 382421",
        "Kudasan, Gandhinagar",
        23.1844953, 72.6297208,
        chairs=3,
    ),
    _salon(
        "Muse Unisex Salon",
        "Unisex salon at Pramukh Mastana",
        "D-93, Pramukh Mastana Complex, near Kabir Beauty World, Kudasan, Gandhinagar, Gujarat 382421",
        "Kudasan, Gandhinagar",
        23.1803, 72.6305,
        chairs=4, rating=4.9, haircut=800, beard=300, beard_name="Beard styling",
    ),
    _salon(
        "Jj Hair Studio",
        "Hair studio on Palm Road",
        "Palm Road, Kudasan, Gandhinagar, Gujarat 382421",
        "Kudasan, Gandhinagar",
        23.1836, 72.6270,
        chairs=3, rating=5.0, spa=800,
    ),
    _salon(
        "Skylo Unisex Salon",
        "Unisex salon at Sargasan Cross Road",
        "Sargasan Cross Road, Sargasan, Gandhinagar, Gujarat 382421",
        "Sargasan, Gandhinagar",
        23.1926, 72.6176,
        chairs=4, rating=4.6,
    ),
    _salon(
        "Kunjal Patel Beauty Parlour",
        "Beauty parlour at Sargasan Cross Road",
        "Sargasan Cross Road, Sargasan, Gandhinagar, Gujarat 382421",
        "Sargasan, Gandhinagar",
        23.1906, 72.6156,
        chairs=3, rating=4.8, spa=700,
    ),
    _salon(
        "Apple Beauty Saloon",
        "Salon at Shrifal Height",
        "Shrifal Height, Kudasan, Gandhinagar, Gujarat 382421",
        "Kudasan, Gandhinagar",
        23.1782, 72.6324,
        chairs=3, rating=4.7, spa=800,
    ),
    _salon(
        "Zion Salons",
        "Salon at Urjanagar, Kudasan",
        "Urjanagar 1, Kudasan, Gandhinagar, Gujarat 382421",
        "Kudasan, Gandhinagar",
        23.1768, 72.6265,
        chairs=4, rating=4.7,
    ),
    _salon(
        "Expressions By Sam",
        "Salon below Middle Town Hotel",
        "Below Middle Town Hotel, Kudasan, Gandhinagar, Gujarat 382421",
        "Kudasan, Gandhinagar",
        23.1806, 72.6274,
        chairs=3, rating=4.8, spa=900,
    ),
    _salon(
        "Rk Unisex Spa & Salon",
        "Unisex salon on PDPU Road",
        "PDPU Road, Kudasan, Gandhinagar, Gujarat 382421",
        "Kudasan, Gandhinagar",
        23.1755, 72.6380,
        chairs=3, rating=4.3, spa=900,
    ),
    _salon(
        "Empire Hair & Care",
        "Salon at Meghmalhar, Sector 11",
        "G-18, Meghmalhar Complex, opposite HP Petrol Pump, CH Road, Sector 11, Gandhinagar, Gujarat 382016",
        "Sector 11, Gandhinagar",
        23.2196, 72.6479,
        open_time="08:00", close_time="21:00", chairs=4,
    ),
    _salon(
        "Beauty World",
        "Salon at Super Mall 1, Sector 11",
        "109, Super Mall 1, Sector 11, Gandhinagar, Gujarat 382011",
        "Sector 11, Gandhinagar",
        23.2184, 72.6462,
        chairs=4, rating=4.2, spa=800,
    ),
    _salon(
        "Poonam Beauty Parlour",
        "Parlour on Koba Service Road",
        "Koba Service Road, Sector 9, Gandhinagar, Gujarat 382019",
        "Sector 9, Gandhinagar",
        23.2138, 72.6632,
        chairs=3, rating=5.0, spa=700,
    ),
]

# Ahmedabad. Lakme CG Road uses a published building pin. Shangrila, Himalaya Mall,
# Law Garden, Ambawadi, Dharnidhar, and ISCON Mega Mall use map pins for those places.
# The other pins are the neighbourhood.
_AHMEDABAD = [
    _salon(
        "Lakme Salon CG Road",
        "Lakme salon at Sapphire Building",
        "1st floor, Sapphire Building, Chimanlal Girdharlal Road, near ISCON Arcade, Navrangpura, Ahmedabad, Gujarat 380006",
        "Navrangpura, Ahmedabad",
        23.027938, 72.5572454,
        open_time="10:00", close_time="20:00", chairs=5, rating=4.7, spa=1200,
    ),
    _salon(
        "Lakme Salon Vastrapur",
        "Lakme salon at Ratnakar Nine Square",
        "110, Ratnakar Nine Square, Mansi Road, opposite Keshavbaug Party Plot, Vastrapur, Ahmedabad, Gujarat 380015",
        "Vastrapur, Ahmedabad",
        23.0386, 72.5280,
        chairs=5, spa=1200,
    ),
    _salon(
        "Lakme Salon Prahlad Nagar",
        "Lakme salon at Campus Corner",
        "10, Ground floor, Campus Corner, 100 Feet Road, Prahlad Nagar, Ahmedabad, Gujarat 380015",
        "Prahlad Nagar, Ahmedabad",
        22.9991, 72.5047,
        open_time="10:00", close_time="20:00", chairs=5, spa=1200,
    ),
    _salon(
        "Lakme Salon Thaltej",
        "Lakme salon at Maple Tree",
        "34, Ground floor, Maple Tree, Sun N Step Club Road, near Surdhara Circle, Thaltej, Ahmedabad, Gujarat 380054",
        "Thaltej, Ahmedabad",
        23.0527984, 72.5258218,
        open_time="10:00", close_time="20:00", chairs=5, spa=1200,
    ),
    _salon(
        "Lakme Salon Ambli",
        "Lakme salon at One World West",
        "104, One World West, Bopal Road, Ambli, Ahmedabad, Gujarat 380058",
        "Ambli, Ahmedabad",
        23.0250, 72.4722,
        open_time="10:00", close_time="20:00", chairs=4, spa=1200,
    ),
    _salon(
        "Lakme Salon Science City",
        "Lakme salon at Satyamev Eminence",
        "107, Satyamev Eminence, Science City Road, above McDonald's, Sola, Ahmedabad, Gujarat 380060",
        "Sola, Ahmedabad",
        23.0779, 72.4948,
        open_time="10:00", close_time="20:00", chairs=5, spa=1200,
    ),
    _salon(
        "Lakme Salon Nikol",
        "Lakme salon at Meru Mount Plaza",
        "101-103, Ankur Tenament, Meru Mount Plaza, New India Colony, opposite Prerna Bungalows, Nikol, Ahmedabad, Gujarat 382350",
        "Nikol, Ahmedabad",
        23.0589, 72.6719,
        chairs=4, spa=1200,
    ),
    _salon(
        "Enrich Salon Shyamal",
        "Enrich salon at Shangrila Arcade",
        "Shop 13, Shangrila Arcade, Shyamal Cross Road, Satellite, Ahmedabad, Gujarat 380015",
        "Satellite, Ahmedabad",
        23.0139664, 72.5288636,
        open_time="10:00", close_time="22:00", chairs=5, rating=4.7, spa=1100,
    ),
    _salon(
        "Enrich Salon Sindhu Bhavan",
        "Enrich salon at Stellar",
        "GF/2, Stellar, Sindhu Bhavan Marg, Bodakdev, Ahmedabad, Gujarat 380059",
        "Bodakdev, Ahmedabad",
        23.0404, 72.5091,
        open_time="10:00", close_time="22:00", chairs=5, rating=4.6, spa=1100,
    ),
    _salon(
        "Enrich Salon Prahlad Nagar",
        "Enrich salon at Mondeal Square",
        "B, Mondeal Square, off S.G. Highway, near ISCON Mega Mall, Prahlad Nagar, Ahmedabad, Gujarat 380015",
        "Prahlad Nagar, Ahmedabad",
        23.0296, 72.5066,
        open_time="10:00", close_time="22:00", chairs=5, rating=4.6, spa=1100,
    ),
    _salon(
        "Enrich Salon Maninagar",
        "Enrich salon at Rudraksh",
        "Shop 1A, first floor, Rudraksh, Kanakaria Maninagar Road, Maninagar, Ahmedabad, Gujarat 380008",
        "Maninagar, Ahmedabad",
        23.0002, 72.6102,
        chairs=4, spa=1100,
    ),
    _salon(
        "Enrich Salon Himalaya Mall",
        "Enrich salon at Himalaya Mall",
        "Himalaya Mall, Drive-In Road, Memnagar, Ahmedabad, Gujarat 380052",
        "Memnagar, Ahmedabad",
        23.0472, 72.5315,
        chairs=5, spa=1100,
    ),
    _salon(
        "Enrich Salon Science City",
        "Enrich salon on Science City Road",
        "Science City Road, Sola, Ahmedabad, Gujarat 380060",
        "Sola, Ahmedabad",
        23.0764, 72.4966,
        chairs=4, rating=4.7, spa=1100,
    ),
    _salon(
        "Enrich Salon South Bopal",
        "Enrich salon on Gala Gymkhana Road",
        "Gala Gymkhana Road, South Bopal, Ahmedabad, Gujarat 380058",
        "South Bopal, Ahmedabad",
        23.0235, 72.4705,
        chairs=4, rating=4.7, spa=1100,
    ),
    _salon(
        "Enrich Salon Thaltej",
        "Enrich salon on Zydus Hospital Road",
        "Zydus Hospital Road, Thaltej, Ahmedabad, Gujarat 380059",
        "Thaltej, Ahmedabad",
        23.0478, 72.5108,
        chairs=4, rating=4.8, spa=1100,
    ),
    _salon(
        "Enrich Salon Alpha One",
        "Enrich salon at Alpha One Mall",
        "Alpha One Mall, Vastrapur, Ahmedabad, Gujarat 380015",
        "Vastrapur, Ahmedabad",
        23.0408, 72.5284,
        chairs=5, spa=1100,
    ),
    _salon(
        "Jawed Habib CG Road",
        "Jawed Habib at Shopper's Plaza",
        "102, Shopper's Plaza-1, Chimanlal Girdharlal Road, opposite Municipal Market, Navrangpura, Ahmedabad, Gujarat 380009",
        "Navrangpura, Ahmedabad",
        23.0286, 72.5588,
        open_time="10:00", close_time="21:30", chairs=5, rating=4.2,
        haircut=300, beard=200, beard_name="Shave",
        extra={"id": "womens", "name": "Women's haircut", "category": "Haircut", "price_inr": 500, "duration_min": 40},
    ),
    _salon(
        "Jawed Habib Sindhu Bhavan",
        "Jawed Habib at Stellar",
        "106, first floor, Stellar, opposite Armieda, Sindhu Bhavan Marg, Bodakdev, Ahmedabad, Gujarat 380054",
        "Bodakdev, Ahmedabad",
        23.0392, 72.5079,
        open_time="10:30", close_time="21:30", chairs=5, rating=4.4, color=3500,
    ),
    _salon(
        "Jawed Habib Himalaya Mall",
        "Jawed Habib at Himalaya Mall",
        "GF 117-A, Himalaya Mall, Drive-In Road, Nilmani Society, Memnagar, Ahmedabad, Gujarat 380052",
        "Memnagar, Ahmedabad",
        23.0468, 72.5306,
        open_time="10:00", close_time="21:30", chairs=5,
    ),
    _salon(
        "Jawed Habib Satellite",
        "Jawed Habib at Krishna Tower",
        "Shop 3, 1st floor, Krishna Tower, opposite Aaykar Bhavan, 100 Feet Anand Nagar Road, Satellite, Ahmedabad, Gujarat 380015",
        "Satellite, Ahmedabad",
        23.0230941, 72.5364734,
        chairs=4,
    ),
    _salon(
        "The Forest Salon",
        "Salon at Times Square 2",
        "SF10, B Wing, Times Square 2, near Maple County Road, Bodakdev, Ahmedabad, Gujarat 380054",
        "Bodakdev, Ahmedabad",
        23.0451, 72.5166,
        chairs=4, rating=4.5, color=2200,
    ),
    _salon(
        "Armieda Salon",
        "Salon at Armieda Building",
        "2nd floor, Armieda Building, Sindhu Bhavan Road, Bodakdev, Ahmedabad, Gujarat 380059",
        "Bodakdev, Ahmedabad",
        23.0387, 72.5096,
        open_time="10:00", close_time="20:00", chairs=4,
    ),
    _salon(
        "Chop Shop Unisex Salon",
        "Unisex salon at Rudra Square",
        "33/34, Ground floor, Rudra Square, Nyay Marg, Bodakdev, Ahmedabad, Gujarat 380054",
        "Bodakdev, Ahmedabad",
        23.0439, 72.5181,
        chairs=3,
    ),
    _salon(
        "Nymphs Salon",
        "Salon at Goyal Terrace",
        "3 and 4, 1st floor, Goyal Terrace, Judges Bungalow Cross Road, Bodakdev, Ahmedabad, Gujarat 380054",
        "Bodakdev, Ahmedabad",
        23.0449, 72.5186,
        chairs=3, spa=800,
    ),
    _salon(
        "Tuscany Salon",
        "Salon opposite Municipal Market",
        "Opposite Municipal Market, Navrangpura, Ahmedabad, Gujarat 380009",
        "Navrangpura, Ahmedabad",
        23.0280, 72.5596,
        chairs=3, rating=4.7, spa=900,
    ),
    _salon(
        "Heaven Unisex Salon",
        "Unisex salon in Navrangpura",
        "Navrangpura, Ahmedabad, Gujarat 380009",
        "Navrangpura, Ahmedabad",
        23.0324, 72.5618,
        chairs=4, rating=4.9,
    ),
    _salon(
        "United Nails & Salon",
        "Nails and hair salon on Sindhu Bhavan Marg",
        "Sindhu Bhavan Marg, Bodakdev, Ahmedabad, Gujarat 380059",
        "Bodakdev, Ahmedabad",
        23.0397, 72.5102,
        chairs=4, rating=4.9, spa=900,
    ),
    _salon(
        "Vellora Hair & Beauty Lounge",
        "Hair lounge at Time Square Grand",
        "Time Square Grand, Bodakdev, Ahmedabad, Gujarat 380054",
        "Bodakdev, Ahmedabad",
        23.0436, 72.5168,
        chairs=4, rating=4.9, color=2000,
    ),
    _salon(
        "Glamour Junction Unisex Saloon",
        "Unisex salon at Pakvan Cross Road",
        "Pakvan Cross Road, Bodakdev, Ahmedabad, Gujarat 380054",
        "Bodakdev, Ahmedabad",
        23.0456, 72.5176,
        chairs=3, rating=4.7,
    ),
    _salon(
        "Blades & Scissors",
        "Salon at Zion Z1",
        "Zion Z1, Thaltej, Ahmedabad, Gujarat 380059",
        "Thaltej, Ahmedabad",
        23.0492, 72.5124,
        chairs=3, rating=4.8,
    ),
    _salon(
        "Monopole Salon",
        "Salon at Swastik Cross Road",
        "Swastik Cross Road, Navrangpura, Ahmedabad, Gujarat 380009",
        "Navrangpura, Ahmedabad",
        23.0308, 72.5554,
        chairs=3, rating=4.0,
    ),
    _salon(
        "Cloud 9 Salon",
        "Salon in Vastrapur",
        "Vastrapur, Ahmedabad, Gujarat 380015",
        "Vastrapur, Ahmedabad",
        23.0410, 72.5298,
        chairs=3, rating=4.2, spa=800,
    ),
    _salon(
        "Cleopatra Spa And Salon",
        "Salon at Millenium Plaza",
        "1st floor, Millenium Plaza, Vastrapur, Ahmedabad, Gujarat 380015",
        "Vastrapur, Ahmedabad",
        23.0394, 72.5304,
        chairs=4, spa=1000,
    ),
    _salon(
        "Gallops Hair Salon",
        "Hair salon on Oswal Club Road",
        "A/1, Rajshree Enclave, Oswal Club Road, Ambawadi, Ahmedabad, Gujarat 380015",
        "Ambawadi, Ahmedabad",
        23.0226117, 72.5490834,
        chairs=3,
    ),
    _salon(
        "Naturals Salon Corporate Road",
        "Naturals salon at Ashirwad Paras",
        "101, Ashirwad Paras, Corporate Road, opposite Krishna Bungalow, Ahmedabad, Gujarat 380015",
        "Prahlad Nagar, Ahmedabad",
        23.0292, 72.5086,
        chairs=4, spa=1000,
    ),
    _salon(
        "Toni & Guy Sindhu Bhavan",
        "Toni and Guy on Sindhu Bhavan Road",
        "Sindhu Bhavan Road, Bodakdev, Ahmedabad, Gujarat 380059",
        "Bodakdev, Ahmedabad",
        23.0410, 72.5082,
        chairs=4, rating=4.3, color=2000,
    ),
    _salon(
        "Toni & Guy Science City",
        "Toni and Guy on Science City Road",
        "Mehrora Village, Science City Road, Sola, Ahmedabad, Gujarat 380060",
        "Sola, Ahmedabad",
        23.0788, 72.4936,
        chairs=4, rating=4.7, color=2000,
    ),
    _salon(
        "Decent Hair & Care",
        "Salon at Dharnidhar Cross Road",
        "Dharnidhar Cross Road, Vasna, Ahmedabad, Gujarat 380007",
        "Vasna, Ahmedabad",
        23.0082114, 72.5492824,
        chairs=3, rating=4.6,
    ),
    _salon(
        "Hairloon Unisex Salon",
        "Unisex salon at Jay House",
        "203, Jay House, Swami Narayan Colony, Ram Baug, opposite TGB Cafe, Maninagar, Ahmedabad, Gujarat 380008",
        "Maninagar, Ahmedabad",
        22.9972, 72.6126,
        chairs=3, rating=4.2, spa=800,
    ),
]

GUJARAT_SALONS = _GANDHINAGAR + _AHMEDABAD

_names = [salon["name"] for salon in GUJARAT_SALONS]
if len(_names) != len(set(_names)):
    raise RuntimeError("Gujarat salon names must be unique")
for _salon_row in GUJARAT_SALONS:
    if not (22.90 <= _salon_row["lat"] <= 23.30 and 72.45 <= _salon_row["lng"] <= 72.72):
        raise RuntimeError(f"Pin outside Gujarat band: {_salon_row['name']}")
    if "Gandhinagar" not in _salon_row["area"] and "Ahmedabad" not in _salon_row["area"]:
        raise RuntimeError(f"Area missing city: {_salon_row['name']}")
