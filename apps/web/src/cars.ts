/**
 * Makes and models sold new in Australia, for the Profile's car field: the traveller types a few letters and picks
 * one, so the car is spelt the same for everyone. Current and recent models (roughly the last ten years), so a
 * second-hand car is found too. Bundled in the app: the name is never sent anywhere.
 *
 * Compiled 10 December 2026 from the brands reporting to VFACTS (67 brands as of April 2026) and their Australian
 * line-ups. A car that is not listed can still be typed in full.
 */
export const CAR_MAKES: ReadonlyArray<readonly [make: string, models: readonly string[]]> = [
  ['Abarth', ['500', '500e', '595', '695']],
  ['Alfa Romeo', ['Giulia', 'Giulietta', 'Junior', 'Stelvio', 'Tonale']],
  ['Aston Martin', ['DB11', 'DB12', 'DBX', 'Vantage', 'Vanquish']],
  ['Audi', ['A1', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'Q2', 'Q3', 'Q4 e-tron', 'Q5', 'Q6 e-tron', 'Q7', 'Q8', 'Q8 e-tron', 'e-tron GT', 'RS 3', 'RS 6', 'S3', 'SQ5', 'TT']],
  ['Bentley', ['Bentayga', 'Continental GT', 'Flying Spur']],
  ['BMW', ['1 Series', '2 Series', '3 Series', '4 Series', '5 Series', '7 Series', '8 Series', 'i4', 'i5', 'i7', 'iX', 'iX1', 'iX2', 'iX3', 'M2', 'M3', 'M4', 'X1', 'X2', 'X3', 'X4', 'X5', 'X6', 'X7', 'XM', 'Z4']],
  ['BYD', ['Atto 2', 'Atto 3', 'Dolphin', 'Seal', 'Sealion 5', 'Sealion 6', 'Sealion 7', 'Sealion 8', 'Shark 6']],
  ['Cadillac', ['Lyriq', 'Optiq', 'Vistiq']],
  ['Chery', ['C5', 'E5', 'Omoda 5', 'Tiggo 4', 'Tiggo 4 Hybrid', 'Tiggo 7', 'Tiggo 7 Super Hybrid', 'Tiggo 8', 'Tiggo 8 Super Hybrid', 'Tiggo 9']],
  ['Chevrolet', ['Corvette', 'Silverado 1500', 'Silverado HD']],
  ['Citroën', ['Berlingo', 'C3', 'C4', 'C5 Aircross', 'C5 X']],
  ['Cupra', ['Ateca', 'Born', 'Formentor', 'Leon', 'Tavascan', 'Terramar']],
  ['Deepal', ['E07', 'S05', 'S07']],
  ['Denza', ['B5', 'B8', 'D9', 'Z9 GT']],
  ['Ferrari', ['296', '12Cilindri', 'Purosangue', 'Roma', 'SF90']],
  ['Fiat', ['500', '500e', 'Ducato', 'Scudo']],
  ['Ford', ['Bronco', 'Econoline', 'Escape', 'Everest', 'F-150', 'Fiesta', 'Focus', 'Mondeo', 'Mustang', 'Mustang Mach-E', 'Puma', 'Ranger', 'Ranger PHEV', 'Ranger Raptor', 'Tourneo', 'Transit', 'Transit Custom']],
  ['Foton', ['Tunland']],
  ['GAC', ['Aion UT', 'Aion V', 'Emkoo']],
  ['Geely', ['EX2', 'EX5', 'Starray EM-i']],
  ['Genesis', ['Electrified G80', 'Electrified GV70', 'G70', 'G80', 'GV60', 'GV70', 'GV80']],
  ['GMC', ['Yukon Denali']],
  ['GWM', ['Cannon', 'Cannon Alpha', 'Haval H6', 'Haval H6 GT', 'Haval H7', 'Haval Jolion', 'Ora', 'Tank 300', 'Tank 500', 'Ute']],
  ['Haval', ['H2', 'H6', 'H6 GT', 'H7', 'H9', 'Jolion']],
  ['Honda', ['Accord', 'City', 'Civic', 'Civic Type R', 'CR-V', 'HR-V', 'Jazz', 'Odyssey', 'ZR-V']],
  ['Hyundai', ['Accent', 'Elantra', 'i20 N', 'i30', 'i30 N', 'i30 Sedan', 'Inster', 'Ioniq', 'Ioniq 5', 'Ioniq 6', 'Ioniq 9', 'Kona', 'Kona Electric', 'Palisade', 'Santa Fe', 'Staria', 'Staria Load', 'Tucson', 'Venue']],
  ['Ineos', ['Grenadier', 'Grenadier Quartermaster']],
  ['Isuzu', ['D-Max', 'MU-X']],
  ['Jaecoo', ['J5', 'J7', 'J7 SHS', 'J8']],
  ['Jaguar', ['E-Pace', 'F-Pace', 'F-Type', 'I-Pace', 'XE', 'XF']],
  ['Jeep', ['Avenger', 'Cherokee', 'Compass', 'Gladiator', 'Grand Cherokee', 'Renegade', 'Wrangler']],
  ['Kia', ['Carnival', 'Cerato', 'EV3', 'EV5', 'EV6', 'EV9', 'K4', 'Niro', 'Picanto', 'Rio', 'Seltos', 'Sorento', 'Sportage', 'Stinger', 'Stonic', 'Tasman']],
  ['Lamborghini', ['Huracán', 'Revuelto', 'Temerario', 'Urus']],
  ['Land Rover', ['Defender', 'Discovery', 'Discovery Sport', 'Range Rover', 'Range Rover Evoque', 'Range Rover Sport', 'Range Rover Velar']],
  ['LDV', ['D90', 'Deliver 7', 'Deliver 9', 'eDeliver 7', 'eDeliver 9', 'eT60', 'G10', 'Mifa', 'Mifa 9', 'T60', 'Terron 9']],
  ['Leapmotor', ['B10', 'C10']],
  ['Lexus', ['ES', 'GX', 'IS', 'LBX', 'LC', 'LM', 'LS', 'LX', 'NX', 'RC', 'RX', 'RZ', 'UX']],
  ['Lotus', ['Eletre', 'Emeya', 'Emira']],
  ['Mahindra', ['Pik-Up', 'Scorpio', 'XUV 3XO', 'XUV700']],
  ['Maserati', ['Ghibli', 'GranCabrio', 'GranTurismo', 'Grecale', 'Levante', 'MC20']],
  ['Mazda', ['2', '3', '6', 'BT-50', 'CX-3', 'CX-30', 'CX-5', 'CX-60', 'CX-70', 'CX-8', 'CX-80', 'CX-9', 'CX-90', 'MX-30', 'MX-5']],
  ['McLaren', ['750S', 'Artura', 'GTS']],
  ['Mercedes-Benz', ['A-Class', 'B-Class', 'C-Class', 'CLA', 'CLE', 'E-Class', 'EQA', 'EQB', 'EQE', 'EQS', 'G-Class', 'GLA', 'GLB', 'GLC', 'GLE', 'GLS', 'S-Class', 'Sprinter', 'V-Class', 'Vito', 'X-Class']],
  ['MG', ['3', '4', '5', 'Cyberster', 'HS', 'MG S5 EV', 'QS', 'U9', 'ZS', 'ZS EV', 'ZST']],
  ['Mini', ['Aceman', 'Clubman', 'Convertible', 'Cooper', 'Countryman', 'Hatch']],
  ['Mitsubishi', ['ASX', 'Eclipse Cross', 'Mirage', 'Outlander', 'Outlander PHEV', 'Pajero', 'Pajero Sport', 'Triton']],
  ['Nissan', ['Ariya', 'Juke', 'Leaf', 'Navara', 'Pathfinder', 'Patrol', 'Qashqai', 'X-Trail', 'Z']],
  ['Omoda', ['5', '7', '9', 'E5']],
  ['Peugeot', ['2008', '208', '3008', '308', '408', '5008', '508', 'E-2008', 'E-208', 'Expert', 'Partner']],
  ['Polestar', ['2', '3', '4', '5']],
  ['Porsche', ['718 Boxster', '718 Cayman', '911', 'Cayenne', 'Macan', 'Macan Electric', 'Panamera', 'Taycan']],
  ['RAM', ['1500', '2500', '3500']],
  ['Renault', ['Arkana', 'Captur', 'Kangoo', 'Koleos', 'Master', 'Megane E-Tech', 'Trafic']],
  ['Rolls-Royce', ['Cullinan', 'Ghost', 'Phantom', 'Spectre']],
  ['Skoda', ['Elroq', 'Enyaq', 'Fabia', 'Kamiq', 'Karoq', 'Kodiaq', 'Octavia', 'Scala', 'Superb']],
  ['Smart', ['#1', '#3', '#5']],
  ['SsangYong', ['Korando', 'Musso', 'Rexton', 'Torres']],
  ['Subaru', ['BRZ', 'Crosstrek', 'Forester', 'Impreza', 'Levorg', 'Liberty', 'Outback', 'Solterra', 'WRX']],
  ['Suzuki', ['Baleno', 'Fronx', 'Ignis', 'Jimny', 'S-Cross', 'Swift', 'Swift Sport', 'Vitara']],
  ['Tesla', ['Cybertruck', 'Model 3', 'Model S', 'Model X', 'Model Y']],
  ['Toyota', ['86', 'bZ4X', 'C-HR', 'Camry', 'Corolla', 'Corolla Cross', 'Fortuner', 'GR Corolla', 'GR Yaris', 'GR86', 'Granvia', 'HiAce', 'HiLux', 'Kluger', 'LandCruiser 70', 'LandCruiser 300', 'LandCruiser Prado', 'Prius', 'RAV4', 'Supra', 'Tarago', 'Tundra', 'Yaris', 'Yaris Cross']],
  ['Volkswagen', ['Amarok', 'Caddy', 'Crafter', 'Golf', 'Golf GTI', 'Golf R', 'ID. Buzz', 'ID.4', 'ID.5', 'Multivan', 'Passat', 'Polo', 'T-Cross', 'T-Roc', 'Tayron', 'Tiguan', 'Touareg', 'Transporter']],
  ['Volvo', ['C40', 'EC40', 'EX30', 'EX90', 'S60', 'S90', 'V60', 'XC40', 'XC60', 'XC90']],
  ['XPeng', ['G6', 'G9', 'X9']],
  ['Zeekr', ['007', '009', '7X', 'X']],
];

/** Every "Make Model" the picker knows, in make order then model order. */
export const CARS: readonly string[] = CAR_MAKES.flatMap(([make, models]) => models.map((model) => `${make} ${model}`));

const fold = (text: string) => text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/**
 * Cars matching what was typed, best first: a make typed in full lists all its models; otherwise cars whose make or
 * model starts with the words typed come before ones that only contain them. "corolla" finds Toyota Corolla;
 * "jaec" finds every Jaecoo; "mazda cx-5" narrows to one. Empty input gives nothing.
 */
export function suggestCars(typed: string, limit = 8): string[] {
  const words = fold(typed).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const starts: string[] = [];
  const contains: string[] = [];
  for (const [make, models] of CAR_MAKES) {
    const makeFolded = fold(make);
    for (const model of models) {
      const car = `${make} ${model}`;
      const carFolded = `${makeFolded} ${fold(model)}`;
      const parts = carFolded.split(' ');
      if (!words.every((word) => carFolded.includes(word))) continue;
      // Every typed word begins some word of the car ("to co" → Toyota Corolla); the whole string from its start wins too.
      const atStart = carFolded.startsWith(words.join(' ')) || words.every((word) => parts.some((part) => part.startsWith(word)));
      (atStart ? starts : contains).push(car);
    }
  }
  return [...starts, ...contains].slice(0, limit);
}
