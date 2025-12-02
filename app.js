const express = require('express')
const app = express()
const port = 3000
const axios = require('axios');
const pg = require("pg");
const fs = require("fs");


app.set("view engine", "ejs");
app.use(express.urlencoded({ extended: true }));

const UPSTOXAPI =  'https://api.upstox.com/v2/';

require("dotenv").config();

const client_id = process.env.client_id;
const client_secret = process.env.client_secret;
const redirect_uri = process.env.redirect_uri;

let accessToken;
let ltp;

//DATABASE CONNECTION

// const fs = require("fs");
// const pg = require("pg");

const db = new pg.Client({
      user: process.env.DB_USER || 'postgres',
    host: process.env.DB_HOST || 'localhost',
    database: process.env.DB_NAME || 'stocks',
    password: process.env.DB_PASSWORD || 'rohan',
    port: Number(process.env.DB_PORT) || 5432,

});

db.connect();


// DB FILE LOAD 
async function loadInstruments() {
  // 1. Read JSON file
  const rawData = fs.readFileSync("C:/Users/rohan/Desktop/UIK/complete.json");
  const data = JSON.parse(rawData);

  if (!Array.isArray(data) || data.length === 0) {
    console.error(" JSON file is empty or invalid");
    return;
  }

  console.log(`Found ${data.length} instruments...`);

  // 2. Collect ALL unique keys across all objects
  const keys = [...new Set(data.flatMap(obj => Object.keys(obj)))];

  // 3. Build CREATE TABLE dynamically
  const columns = keys
    .map(key =>
      key === "instrument_key"
        ? `"${key}" TEXT PRIMARY KEY`
        : `"${key}" TEXT`
    )
    .join(", ");

  const createTableQuery = `
    CREATE TABLE IF NOT EXISTS instruments (
      ${columns}
    );
  `;
  await db.query(createTableQuery);
  console.log(" Table created/verified with all JSON fields");

// Create table with ordercount + last_reset
const createOrdersTable = `
  CREATE TABLE IF NOT EXISTS orders (
    id SERIAL PRIMARY KEY,
    ordercount INTEGER NOT NULL
  );
`;
await db.query(createOrdersTable);

const addLastResetColumn = `
  ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS last_reset DATE;
`;
await db.query(addLastResetColumn);

// Ensure exactly one row exists
const ensureSingleRow = `
  INSERT INTO orders (ordercount, last_reset)
  SELECT 0, CURRENT_DATE
  WHERE NOT EXISTS (SELECT 1 FROM orders WHERE id = 1);
`;
await db.query(ensureSingleRow);

console.log("order table created with sigle row");

  // 4. Build INSERT ... ON CONFLICT dynamically
  const colNames = keys.map(k => `"${k}"`).join(", ");
  const placeholders = keys.map((_, i) => `$${i + 1}`).join(", ");
  const updateSet = keys
    .filter(k => k !== "instrument_key")
    .map(k => `"${k}" = EXCLUDED."${k}"`)
    .join(", ");

  const queryText = `
    INSERT INTO instruments (${colNames})
    VALUES (${placeholders})
    ON CONFLICT (instrument_key) DO UPDATE SET
      ${updateSet};
  `;

  // 5. Insert/Update
  for (let item of data) {
    const values = keys.map(k =>
      item[k] !== null && item[k] !== undefined ? item[k].toString() : null
    );
    await db.query(queryText, values);
  }

  console.log(" All instruments loaded/updated in Postgres");
  //await db.end();
}

loadInstruments().catch(console.error);

// ----------------------------------------REST API ------------------------------------------

//console.log(client_id, redirect_uri);
app.get('/', (req, res) => {
  res.redirect('/login')
})

// AUTHENTICATION
app.get("/login", (req, res) => {
  
  const auth_url = 'https://api.upstox.com/v2/login/authorization/dialog?' +
    `client_id=${encodeURIComponent(client_id)}` +
    `&response_type=code` +
    `&redirect_uri=${encodeURIComponent(redirect_uri)}`;
 console.log(auth_url)
  res.redirect(auth_url); // send user to login
});

// HOME PAGE
app.get('/orderplacement/interface', async (req,res) => {
  res.render("index.ejs");
        const code = req.query.code;
    try {
        const access = await fetchAuthToken(code);
        //console.log("fetchAuth worked fine");
        //console.log("access Token :- " + access.access_token);
        accessToken = access.access_token; 
        update_data(accessToken);
        console.log(accessToken);
    } catch (error) {
        console.log(error.message);
    }
})

// ORDER API
app.post('/buy',async (req,res) => {
  let {type} = req.body;
 // console.log(type);
  if (!type) {
  return res.status(400).json({ success: false, error: "type is required" });
  
}
  try {
    const response = await getquant(accessToken);
    const quant = response.data.equity.available_margin;

    console.log("Quant -->" + quant);

    console.log(quant);
  const result = await buy_order(ltp, type, accessToken,0);
} catch (e) {
  console.error(e);
  res.status(500).json({ success: false, error: e.message });
}

})

app.post('/squareoff', async(req,res) => {
  try {
    const result = await squareoff(accessToken);
    //console.log(result);
    res.redirect('/orderplacement/interface');
  } catch (err) {
    console.error('Error during squareoff:');
    res.status(500).send('Something went wrong while squareing off.');
  }
})


// Function for AUTH TOKEN 
async function fetchAuthToken(code) {   //Working fine
    const token_headers = {
        'Accept': 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      };
  const token_data = {
    code: code,
    client_id: client_id,
    client_secret: client_secret,
    redirect_uri: redirect_uri, 
    grant_type: "authorization_code",
  };
  const token_url = 'https://api.upstox.com/v2/login/authorization/token';
  try {
    const response = await axios.post(
      token_url,
      new URLSearchParams(token_data),
      { headers: token_headers }
    );
    console.log(response.data)
    return response.data; 
  } catch (error) {
    console.error("Token exchange failed:", error.response?.data || error.message);
    throw new Error("Failed to fetch authentication token");
  }

}

// ----------------DATA FETCHING-----
// API CALL TO FETCH DATA

async function fetchData(access){      // Working fine
    const auth = 'Bearer ' + access;
     //console.log("fetchdata :-",auth)
    const headers = {
        'Authorization': auth,
        'Accept': 'application/json',        
    }
    const params = {
        instrument_key: 'NSE_INDEX|Nifty Bank', 
      };
      try {
  
        const response = await axios.get(UPSTOXAPI + 'market-quote/quotes',{headers,params})
        
        // console.log(JSON.stringify(response.data))
        // console.log("================================")
        console.log("NEW DATA");
        //  console.log(response.data)
        let myobj = JSON.stringify(response.data)
        myobj = JSON.parse(myobj);
        
        // console.log("Open :- ",myobj.data["NSE_INDEX:Nifty Bank"].ohlc.open);
         console.log("LTP :- ",myobj.data["NSE_INDEX:Nifty Bank"].last_price);
        // console.log("TIME STAMP :- ",myobj.data["NSE_INDEX:Nifty Bank"].timestamp);
        // console.log("Current High Price",highPrice);
        // console.log("Current Low Price",lowPrice);
         ltp = myobj.data["NSE_INDEX:Nifty Bank"].last_price
        
    } catch (error) {
        console.log(error.message)
    }
}

async function fetchoptionprice(instrumentKey,access){
  
    const url = `https://api.upstox.com/v3/market-quote/ltp?instrument_key=${instrumentKey}`;
    
  const headers = {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
    'Authorization': 'Bearer ' + access,
  };

  try {
    const response = await axios.get(url, { headers });
          
    console.log("Full response:", response.data);

    const key = Object.keys(response.data.data)[0];
    console.log("Actual instrument key:", key);

    const quote = response.data.data[key];

    if (!quote) {
      throw new Error("Quote not found for key: " + key);
    }
    
    console.log(instrumentKey);
const lastPrice = quote.last_price;

    console.log("Last Price:", lastPrice);
    return lastPrice;

  } catch (error) {
    console.error("Error fetching price:", error.message);
  }
        
} 

//getInstrumentKey(60000,'CE');
// Instrument Key Function
async function getInstrumentKey(ltp,cepe){  
    ltp = ltp/100;
    ltp = Math.trunc(ltp);
    ltp = ltp *100

    if(cepe === "CE")ltp = ltp + ' ' + "CE";
    if(cepe === "PE")ltp = ltp + ' ' + "PE";
    let key = 'BANKNIFTY'
    let option = key + ' ' + ltp ;
    let expiry = getExpiryLastTuesday();
    console.log( option + ' ' + expiry );
 const response = await db.query("SELECT instrument_key FROM public.instruments WHERE trading_symbol = '"+ option + ' ' + expiry + "'");
 //console.log(response.rows[0].instrument_key);
 //console.log(response)
 return response.rows[0].instrument_key
 }

 // GET EXPIRY
function getExpiryLastTuesday() {
  // Helper: last Tuesday for a given year and monthIndex (0–11)
  function getLastTuesday(year, monthIndex) {
    // Day 0 of next month = last day of this month
    const d = new Date(year, monthIndex + 1, 0);

    // 2 = Tuesday
    while (d.getDay() !== 2) {
      d.setDate(d.getDate() - 1);
    }
    return d;
  }

  const today = new Date();

  // Work with "date only" (ignore time of day)
  const todayDateOnly = new Date(today.getFullYear(), today.getMonth(), today.getDate());

  let year = today.getFullFullYear ? today.getFullYear() : today.getYear() + 1900; // fallback safety
  let monthIndex = today.getMonth(); // 0–11

  let lastTuesdayThisMonth = getLastTuesday(year, monthIndex);
  const lastTueDateOnly = new Date(
    lastTuesdayThisMonth.getFullYear(),
    lastTuesdayThisMonth.getMonth(),
    lastTuesdayThisMonth.getDate()
  );

  // If today is AFTER this month's last Tuesday, move to next month
  if (todayDateOnly > lastTueDateOnly) {
    monthIndex++;
    if (monthIndex > 11) {
      monthIndex = 0;
      year++;
    }
    lastTuesdayThisMonth = getLastTuesday(year, monthIndex);
  }

  const day = String(lastTuesdayThisMonth.getDate()).padStart(2, '0');

  const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN",
                  "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

  const monthStr = months[lastTuesdayThisMonth.getMonth()];
  const yearShort = lastTuesdayThisMonth.getFullYear().toString().slice(-2);

  return `${day} ${monthStr} ${yearShort}`;
}

// Usage:
let expiry = getExpiryLastTuesday();
console.log(expiry);  // e.g. "30 DEC 25"


 // Updating orders in db
async function updateOrderCount(newCount) {
   const query = `
    UPDATE orders
    SET ordercount = $1
    WHERE id = 1
    RETURNING *;
  `;
  const values = [newCount];

  const result = await db.query(query, values);
  return result.rows[0];
}

// GET ORDER COUNT
// async function getOrderCount() {
//   const result = await db.query('SELECT ordercount FROM orders WHERE id = 1');
//   if (result.rows.length === 0) return 0;        // fallback
//   return Number(result.rows[0].ordercount);
// }
async function getAndResetOrderCountIfNeeded() {
  const result = await db.query(`
    UPDATE orders
    SET 
      ordercount = CASE
        WHEN last_reset IS NULL OR last_reset < CURRENT_DATE THEN 0
        ELSE ordercount
      END,
      last_reset = CASE
        WHEN last_reset IS NULL OR last_reset < CURRENT_DATE THEN CURRENT_DATE
        ELSE last_reset
      END
    WHERE id = 1
    RETURNING ordercount;
  `);

  return Number(result.rows[0].ordercount);
}


// test block
// (async () => {
//   try {
//     await updateOrderCount(0);
//     const test = await getOrderCount();
//     console.log("Order count is:", test);
//   } catch (err) {
//     console.error("Error while getting order count:", err);
//   }
// })();

 // BUY FUNCTION
 async function buy_order(ltp, cepe, access, quant) {  // Working fine works only in between market hours
      const result = await db.query('SELECT * FROM orders');
    console.log(result.rows);
  
   const instrumentKey = await getInstrumentKey(ltp, cepe); // Wait for instrument key retrieval

 
    
          const url = 'https://api-hft.upstox.com/v3/order/place';
          const headers = {
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'Authorization': 'Bearer ' + access,
          };

          const data = {
            quantity: 35,
            product: 'D',
            validity: 'DAY',
            price: 0,
            tag: 'string',
            instrument_token: instrumentKey,
            order_type: 'MARKET',
            transaction_type: 'BUY',
            disclosed_quantity: 0,
            trigger_price: 0,
            is_amo: false,
            slice: true
          };

          axios.post(url, data, { headers })
            .then(response => {
              console.log(response);
              console.log('Response of buy order function:', response.data);
            })
            .catch(error => {
              console.error('Error in buy order function:', error.message);
            });
}
async function squareoff(access) {
  console.log(access);
  const url =  'https://api.upstox.com/v2/order/positions/exit?segment=NSE_FO';
  
  const headers =  {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'Authorization': 'Bearer ' + access,
        }
  try {
    const response = await axios.post(url,{},{headers});

    console.log('Response:', response.data);
    return response.data; 
  } catch (error) {
     console.error('Error in squareoff ------------------------------->:');
  console.error('Message:', error.message);

  if (error.response) {
    console.error('Status:', error.response.status);
    console.error('Response data:', JSON.stringify(error.response.data, null, 2));
  } else {
    console.error('No response from server:', error);
  }

  throw error;
  }
}
async function getquant(access){
    const url = 'https://api.upstox.com/v2/user/get-funds-and-margin';

const headers = {
  'Content-Type': 'application/json',
  'Accept': 'application/json',
  'Authorization': 'Bearer ' + access,
};

const response = await axios.get(url, { headers });

  //console.log(response.status);
  //console.log(response.data);

    return response.data;
}

function update_data(access){  // Working fine
    fetchData(access)
    setInterval(() => {
        fetchData(access);
    }, 2000);
} 

app.get('/hola', (req, res) => {
  res.send('Hello World!')
})

app.listen(port, () => {
  console.log(`Example app listening on port ${port}`)
})