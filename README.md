# 📸 Studio Capture Service
> **Playwright Mobile Flaw Detector & Side-by-Side Comparison Stitcher**  
> GitHub Repository: [github.com/johnpuri/studio-capture-service](https://github.com/johnpuri/studio-capture-service)

---

## 🎯 Role in Microservices Topology
The **Capture Service** runs inside an isolated, unprivileged Playwright Chromium sandbox (`pwuser`, network-isolated from internal databases). It is responsible for:
1. Emulating mobile viewport (iPhone 14: 390 x 844 px, DPR 3).
2. Detecting undeniable vertical-specific mobile flaws:
   - **Restaurants:** Unreadable PDF menu links requiring pinch-and-zoom.
   - **Salons:** Buried booking buttons requiring > 3 scrolls.
   - **Dentists & Contractors:** Emergency dispatch phone number buried > 1,200px or missing `tel:` link.
3. Capturing high-resolution viewport screenshots of the flaw.
4. Using **Sharp** to stitch a Before (Current Website Flaw) vs. After (Modern Concept Fix) comparison JPEG (~120 KB) for inline CID email outreach.
