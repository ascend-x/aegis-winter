# Sources and credits

- Shelter names, NS codes, district and nightly counts come from the Delhi Urban Shelter Improvement Board [occupancy report](https://www.delhishelterboard.in/occupancy-report/), [district list](https://delhishelterboard.in/occupancy-report/index-ag2.php) and linked shelter details. Source snapshots are local build inputs. No government endorsement is implied.
- Map and routing data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL 1.0. Delhi extract from [OSM France](https://download.openstreetmap.fr/extracts/asia/india/). Use a suitable tile provider before scaling beyond the [tile policy](https://operations.osmfoundation.org/policies/tiles/).
- Weather and air quality estimates from [Open-Meteo](https://open-meteo.com/en/terms), including [CAMS](https://atmosphere.copernicus.eu/) air quality data. Forecast values are estimates.
- [Qwen2.5 1.5B Instruct GGUF](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF) by the Qwen team, downloaded separately. Inference uses llama.cpp via llama-cpp-python.
- AWS Cedar through cedarpy, AWS SDK for Python, DynamoDB Local, optional Strands Agents and Bedrock. DynamoDB Local runs from Amazon's own container under its distribution terms.
- OSRM, Google OR-Tools, FastAPI, Uvicorn, HTTPX, lxml, Next.js, React, TypeScript, Leaflet, Lucide, Inter and Manrope via Fontsource. Browser tests use Playwright. Captions use Lato.
- Runtime downloads remain subject to upstream terms. See package-lock.json and requirements.txt for dependency versions. Model weights, road data, service containers and dependency trees are not distributed in this source repository.
