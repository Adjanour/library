export default Location;
/**
 * Location class
 */
declare class Location {
    /**
     * Start location
     * @member {object} start
     * @property {number} bin
     * @property {string} cfi
     * @property {string} href
     * @property {number} index
     * @property {number} percentage
     * @memberof Location
     * @readonly
     */
    readonly start: {};
    /**
     * End location
     * @member {object} end
     * @property {number} bin
     * @property {string} cfi
     * @property {string} href
     * @property {number} index
     * @property {number} percentage
     * @memberof Location
     * @readonly
     */
    readonly end: {};
    /**
     * Set location properties
     * @param {object} [props]
     * @param {number} [props.start.bin]
     * @param {string} [props.start.cfi]
     * @param {number} [props.start.index]
     * @param {number} [props.start.percentage]
     * @param {number} [props.end.bin]
     * @param {string} [props.end.cfi]
     * @param {number} [props.end.index]
     * @param {number} [props.end.percentage]
     */
    set(props?: object): this;
    /**
     * Clear locations
     */
    clear(): void;
    /**
     * Destroy the Location object
     */
    destroy(): void;
}
